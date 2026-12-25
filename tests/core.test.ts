import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { analyzeMatrix, evaluatePhasorExpression } from '../src/shared/mathTools'
import { updateSm2Schedule } from '../src/shared/sm2'
import { createDefaultSettings } from '../src/shared/defaults'
import { VaultStore } from '../src/main/vault/vaultStore'
import { executeMemoryTool } from '../src/main/ai/memoryTools'
import {
  buildChatRequestBody,
  isReasoningModelName,
  runDirectApiTurn,
  testDirectApiConnection
} from '../src/main/ai/directApiEngine'
import { AcpClientManager, evaluateAcpPermissionRequest } from '../src/main/ai/acpEngine'
import { compactRecordMessages, findInvalidMessageIds } from '../src/main/ai/conversationTools'
import { MentorService } from '../src/main/ai/mentorService'
import { sanitizeSvgMarkup } from '../src/shared/svgSanitize'
import { resolvePenButtons, shouldToggleFloatBallFromSidebar } from '../src/shared/penButton'
import {
  ensureRecordInSubjectTabs,
  getItemDraftVersion,
  isItemInDraftVersion,
  pickSubjectTargetRecordId,
  reconcileSubjectTabs,
  removeDraftVersionFromRecord,
  removeRecordFromSubjectTabs
} from '../src/shared/draftIsolation'
import { DEFAULT_SUBJECTS } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempVault(): VaultStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwk-mentor-test-'))
  tempDirs.push(dir)
  return new VaultStore(dir)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
    } catch {
      // Windows 临时目录释放延迟兜底
    }
  }
})

describe('理工科离线计算核心', () => {
  it('复数与相量计算支持极坐标、直角坐标与并联运算符 //', () => {
    // 10 // 10 = 5
    const r1 = evaluatePhasorExpression('10 // 10')
    expect(r1.real).toBeCloseTo(5, 4)
    expect(r1.imag).toBeCloseTo(0, 4)

    // 10∠30° => 8.6603 + j5
    const r2 = evaluatePhasorExpression('10∠30°')
    expect(r2.real).toBeCloseTo(8.66025, 3)
    expect(r2.imag).toBeCloseTo(5, 3)
    expect(r2.magnitude).toBeCloseTo(10, 4)
    expect(r2.angleDeg).toBeCloseTo(30, 3)

    // (6+j8) 的模为 10
    const r3 = evaluatePhasorExpression('(3+j4) * 2')
    expect(r3.magnitude).toBeCloseTo(10, 4)
  })

  it('矩阵分析输出正确秩、行列式、逆矩阵及 RREF 分步过程', () => {
    const res = analyzeMatrix([
      [2, 1],
      [5, 3]
    ])
    expect(res.rank).toBe(2)
    expect(res.determinant).toBeCloseTo(1, 5)
    expect(res.rref).toEqual([
      [1, 0],
      [0, 1]
    ])
    expect(res.inverse?.[0][0]).toBeCloseTo(3, 5)
    expect(res.inverse?.[0][1]).toBeCloseTo(-1, 5)
    expect(res.steps.length).toBeGreaterThan(2)
  })

  it('SM-2 错题调度根据掌握质量更新复习间隔', () => {
    const base = { repetitions: 0, intervalDays: 0, easeFactor: 2.5, dueAt: 0 }
    const r1 = updateSm2Schedule(base, 4, 1_000_000)
    expect(r1.mastery).toBe('good')
    expect(r1.review.intervalDays).toBe(1)

    const r2 = updateSm2Schedule(r1.review, 2, 2_000_000)
    expect(r2.mastery).toBe('careless')
    expect(r2.review.repetitions).toBe(0)
  })
})

describe('自动历史存储、Embedding 向量 API 与 AI 记忆工具', () => {
  it('支持 Embedding API 向量化、语义检索与 AI 工具读写修改保存', async () => {
    // 起一个本地 Mock Embedding 服务器
    const embedServer = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const text: string = String(body.input || '')
        // 根据关键词生成可区分的 3 维语义向量
        const vec = [
          text.includes('戴维南') || text.includes('受控源') ? 1 : 0.05,
          text.includes('特征值') || text.includes('矩阵') ? 1 : 0.05,
          text.includes('积分') || text.includes('中值') ? 1 : 0.05
        ]
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: [{ embedding: vec }] }))
      })
    })

    await new Promise<void>((resolve) => embedServer.listen(0, '127.0.0.1', resolve))
    const port = (embedServer.address() as any).port

    try {
      const vault = makeTempVault()
      const settings = createDefaultSettings()
      settings.embedding.enabled = true
      settings.embedding.reuseApiAuth = false
      settings.embedding.baseUrl = `http://127.0.0.1:${port}/v1`
      settings.embedding.apiKey = 'test-emb-key'
      settings.embedding.model = 'mock-embed'
      vault.saveSettings(settings)

      const rec1 = vault.createRecord('circuits', '含受控源戴维南等效电路')
      const rec2 = vault.createRecord('linear_algebra', '实对称矩阵特征值正交对角化')

      // AI 工具直接修改并保存 rec1 内容
      const upd = await executeMemoryTool(
        vault,
        rec1.id,
        'update_study_record',
        JSON.stringify({
          recordId: rec1.id,
          summary: '求等效电阻时独立源置零，受控源保留并外加测试源。',
          pitfalls: ['受控源误置零'],
          tags: ['戴维南等效', '受控源']
        })
      )
      expect(upd.mutatedRecordId).toBe(rec1.id)

      await vault.indexRecordEmbedding(rec1.id, true)
      await vault.indexRecordEmbedding(rec2.id, true)

      const hits = await vault.semanticSearch('戴维南受控源等效电阻怎么算', { topK: 2 })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0].recordId).toBe(rec1.id)
      expect(hits[0].method).toBe('vector')

      const readRes = await executeMemoryTool(
        vault,
        rec1.id,
        'read_study_record',
        JSON.stringify({ recordId: rec1.id })
      )
      expect(readRes.outputJson).toContain('受控源误置零')
    } finally {
      embedServer.close()
    }
  })

  it('Direct API 流式 SSE 支持 Tool Calling 自动修改保存历史记录', async () => {
    let callCount = 0
    const mockApi = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        callCount++
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        if (callCount === 1) {
          // 第一轮：AI 主动调用 update_study_record 修改保存笔记
          const args = JSON.stringify({
            summary: '移项时负号已修正，最终解为 x=3。',
            pitfalls: ['移项漏变号']
          })
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: 'call_1', function: { name: 'update_study_record', arguments: args } }
                    ]
                  }
                }
              ]
            })}\n\n`
          )
          res.write('data: [DONE]\n\n')
          res.end()
        } else {
          // 第二轮：流式回复学生
          res.write(
            `data: ${JSON.stringify({
              choices: [{ delta: { content: '我已帮你定位移项符号马虎，' } }]
            })}\n\n`
          )
          res.write(
            `data: ${JSON.stringify({
              choices: [{ delta: { content: '并把防坑点保存进笔记啦！' } }]
            })}\n\n`
          )
          res.write('data: [DONE]\n\n')
          res.end()
        }
      })
    })

    await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', resolve))
    const port = (mockApi.address() as any).port

    try {
      const vault = makeTempVault()
      const settings = createDefaultSettings()
      settings.api.baseUrl = `http://127.0.0.1:${port}/v1`
      settings.api.apiKey = 'sk-mock'
      settings.api.proxy.enabled = false
      settings.api.enableMemoryTools = true
      vault.saveSettings(settings)

      const rec = vault.createRecord('calculus', '一元方程草稿')
      const events: string[] = []
      const turn = await runDirectApiTurn({
        settings,
        vault,
        record: rec,
        payload: {
          requestId: 'req_1',
          recordId: rec.id,
          mode: 'check_careless',
          userText: '帮我查一下草稿有没有马虎并顺手记录下来'
        },
        ragHits: [],
        signal: new AbortController().signal,
        emit: (ev) => events.push(ev.type)
      })

      expect(turn.content).toContain('防坑点保存进笔记')
      expect(events).toContain('record_mutated')
      const reloaded = vault.getRecord(rec.id)!
      expect(reloaded.pitfalls).toContain('移项漏变号')
      expect(reloaded.summary).toContain('x=3')
    } finally {
      mockApi.close()
    }
  })

  it('ACP 客户端完成握手、图像块传输、流式回复与笔记回写同步', async () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('circuits', 'ACP 戴维南测试题')
    const settings = createDefaultSettings()
    settings.activeEngine = 'acp'
    settings.acp.activeProfileId = 'mock-acp'
    settings.acp.profiles = [
      {
        id: 'mock-acp',
        name: 'Mock ACP',
        command: process.execPath,
        args: [path.resolve(__dirname, 'mock-acp-agent.mjs')],
        cwd: vault.rootDir,
        env: {},
        inheritProxy: false
      }
    ]
    vault.saveSettings(settings)

    const acp = new AcpClientManager(vault)
    try {
      const status = await acp.connect(settings.acp.profiles[0])
      expect(status.connected).toBe(true)
      expect(status.supportsImage).toBe(true)

      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

      const res = await acp.runPromptTurn({
        settings,
        record: rec,
        payload: {
          requestId: 'req_acp',
          recordId: rec.id,
          mode: 'check_careless',
          userText: '请看图核对我的推导并更新笔记',
          imagesBase64: [{ dataUrl: tinyPng, label: '手写草稿' }]
        },
        ragHits: [],
        signal: new AbortController().signal,
        emit: () => {}
      })

      expect(res.content).toContain('收到图像+文本')
      const synced = vault.getRecord(rec.id)!
      expect(synced.summary).toContain('受控源置零时不可移除受控源本身')
    } finally {
      await acp.disconnect()
    }
  })

  it('Direct API 本地代理开关启用后真实通过本地代理端口路由', async () => {
    let proxyHitCount = 0
    const mockProxy = http.createServer((req, res) => {
      proxyHitCount++
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'proxied-model' }] }))
    })
    await new Promise<void>((resolve) => mockProxy.listen(0, '127.0.0.1', resolve))
    const proxyPort = (mockProxy.address() as any).port

    try {
      const settings = createDefaultSettings()
      settings.api.baseUrl = 'http://example.invalid/v1'
      settings.api.apiKey = 'sk-proxy-test'
      settings.api.proxy = { enabled: true, url: `http://127.0.0.1:${proxyPort}` }

      const res = await testDirectApiConnection(settings)
      expect(res.ok).toBe(true)
      expect(proxyHitCount).toBe(1)
      expect(res.message).toContain('已走代理')
    } finally {
      mockProxy.close()
    }
  })

  it('分科图库按日期自动归档且不同科目严格不通用', () => {
    const vault = makeTempVault()
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

    const g1 = vault.addGalleryItem('circuits', tinyPng, '戴维南全屏批注')
    const g2 = vault.addGalleryItem('calculus', tinyPng, '中值定理全屏批注')

    expect(g1.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(vault.listGallery('circuits').map((i) => i.id)).toEqual([g1.id])
    expect(vault.listGallery('calculus').map((i) => i.id)).toEqual([g2.id])
    expect(vault.listGallery('linear_algebra')).toHaveLength(0)

    expect(vault.deleteGalleryItem(g1.id)).toBe(true)
    expect(vault.listGallery('circuits')).toHaveLength(0)
    expect(vault.listGallery('calculus')).toHaveLength(1)
  })
})

describe('工程可靠性与安全加固回归测试', () => {
  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

  it('P0-4: 画布增量保存 saveCanvasState 不会覆盖主进程刚写入的 AI 回复与笔记', () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('circuits', '竞态测试题')

    // 模拟主进程 AI 回合结束追加回复与总结
    vault.saveRecord({
      ...rec,
      summary: 'AI 写入的精炼总结',
      messages: [
        { id: 'm1', role: 'assistant', content: '这里移项漏了负号', createdAt: Date.now() }
      ]
    })

    // 模拟渲染进程拿着旧快照继续画画后增量保存画布状态
    vault.saveCanvasState(rec.id, {
      strokes: [
        {
          id: 's1',
          layer: 'draft',
          draftVersion: 1,
          color: '#000',
          baseWidth: 2,
          opacity: 1,
          points: [{ x: 10, y: 20, pressure: 0.5, t: 1 }]
        }
      ]
    })

    const latest = vault.getRecord(rec.id)!
    expect(latest.strokes).toHaveLength(1)
    expect(latest.messages).toHaveLength(1)
    expect(latest.messages[0].content).toContain('移项漏了负号')
    expect(latest.summary).toBe('AI 写入的精炼总结')
  })

  it('P0-5: 配置文件 JSON 损坏时自动生成 .corrupt 备份而不静默覆盖', () => {
    const vault = makeTempVault()
    fs.writeFileSync(vault.settingsPath, '{ broken json !!!', 'utf8')
    const settings = vault.getSettings()
    expect(settings.activeEngine).toBe('api')
    const backups = fs.readdirSync(vault.rootDir).filter((f) => f.startsWith('settings.json.corrupt-'))
    expect(backups.length).toBeGreaterThanOrEqual(1)
  })

  it('P0-6: 删除记录同步回收该记录独占的 assets 图片且不误删图库图片', () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('calculus', '资源回收测试')
    const probAsset = vault.saveAssetDataUrl(tinyPng, 'prob')
    const turnAsset = vault.saveAssetDataUrl(tinyPng, 'turn')
    const galItem = vault.addGalleryItem('calculus', tinyPng, '图库图')

    vault.saveRecord({
      ...rec,
      problemImages: [{ id: 'p1', assetName: probAsset, caption: '题图', createdAt: Date.now() }],
      messages: [{ id: 'm1', role: 'user', content: '看图', images: [turnAsset], createdAt: Date.now() }]
    })

    expect(fs.existsSync(vault.getAssetPath(probAsset))).toBe(true)
    expect(fs.existsSync(vault.getAssetPath(turnAsset))).toBe(true)
    expect(fs.existsSync(vault.getAssetPath(galItem.assetName))).toBe(true)

    vault.deleteRecord(rec.id)

    expect(fs.existsSync(vault.getAssetPath(probAsset))).toBe(false)
    expect(fs.existsSync(vault.getAssetPath(turnAsset))).toBe(false)
    // 图库图片仍应安全保留
    expect(fs.existsSync(vault.getAssetPath(galItem.assetName))).toBe(true)
  })

  it('P1-7: ACP 权限网关仅放行记忆库内安全读写，严格拦截 shell 执行与越界路径', () => {
    const vault = makeTempVault()
    const insidePath = path.join(vault.notesDir, 'rec_1.md')
    const outsidePath = path.resolve(vault.rootDir, '..', 'outside_secret.txt')

    expect(
      evaluateAcpPermissionRequest({ toolCall: { kind: 'edit', locations: [{ path: insidePath }] } }, vault.rootDir)
        .allow
    ).toBe(true)

    expect(
      evaluateAcpPermissionRequest({ toolCall: { kind: 'edit', locations: [{ path: outsidePath }] } }, vault.rootDir)
        .allow
    ).toBe(false)

    expect(
      evaluateAcpPermissionRequest({ toolCall: { kind: 'execute', title: 'Run shell command' } }, vault.rootDir).allow
    ).toBe(false)

    expect(
      evaluateAcpPermissionRequest({ toolCall: { kind: 'delete', locations: [{ path: insidePath }] } }, vault.rootDir)
        .allow
    ).toBe(false)
  })

  it('P3-27: 推理模型自动省略 temperature 并使用 max_completion_tokens', () => {
    expect(isReasoningModelName('o3-mini')).toBe(true)
    expect(isReasoningModelName('gpt-5')).toBe(true)
    expect(isReasoningModelName('deepseek-reasoner')).toBe(true)
    expect(isReasoningModelName('gpt-4o')).toBe(false)

    const reasoningReq = buildChatRequestBody({
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
      maxTokens: 2048,
      stream: true
    })
    expect(reasoningReq.temperature).toBeUndefined()
    expect(reasoningReq.max_tokens).toBeUndefined()
    expect(reasoningReq.max_completion_tokens).toBe(2048)

    const normalReq = buildChatRequestBody({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.3,
      maxTokens: 2048,
      stream: true
    })
    expect(normalReq.temperature).toBe(0.3)
    expect(normalReq.max_tokens).toBe(2048)
    expect(normalReq.max_completion_tokens).toBeUndefined()
  })

  it('AI 自定义图元 SVG 安全清洗并持久化保存与删除', () => {
    const dirty =
      'NAME: NPN\n<svg viewBox="0 0 120 120" onload="alert(1)"><script>evil()</script><circle cx="60" cy="60" r="30" stroke="currentColor" onclick="hack()"/></svg>'
    const clean = sanitizeSvgMarkup(dirty)
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('onload')
    expect(clean).not.toContain('onclick')
    expect(clean).toContain('viewBox="0 0 120 120"')

    const vault = makeTempVault()
    const saved = vault.saveCustomStamp({ name: 'NPN 三极管', category: 'circuits', svg: dirty })
    expect(vault.listCustomStamps('circuits').map((s) => s.id)).toEqual([saved.id])
    expect(vault.listCustomStamps('math')).toHaveLength(0)
    expect(vault.deleteCustomStamp(saved.id)).toBe(true)
    expect(vault.listCustomStamps()).toHaveLength(0)
  })

  it('独立每日学习热力图统计支持多科目累加且删草稿不丢记录', () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('circuits', '三相电路测试')
    vault.recordActivity('circuits', 'draft', rec.title, '2026-12-02')
    vault.recordActivity('circuits', 'ai', rec.title, '2026-12-02')
    vault.recordActivity('calculus', 'overlay', '中值定理批注', '2026-12-02')

    // 即使删除草稿页，热力图活动记录依然保留
    vault.deleteRecord(rec.id)

    const cal = vault.getActivityCalendar()
    expect(cal['2026-12-02'].circuits.total).toBe(2)
    expect(cal['2026-12-02'].circuits.draftEdits).toBe(1)
    expect(cal['2026-12-02'].circuits.aiTurns).toBe(1)
    expect(cal['2026-12-02'].calculus.overlaySaves).toBe(1)
  })

  it('对话管理：支持无效内容清理、对话压缩、单条删除资源回收与单句重新生成', async () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('calculus', '对话管理测试题')
    const turnImg = vault.saveAssetDataUrl(tinyPng, 'turn')

    vault.saveRecord({
      ...rec,
      messages: [
        { id: 'm1', role: 'user', content: 'test', createdAt: 1 },
        { id: 'm2', role: 'assistant', content: '（未收到文本回复）', createdAt: 2 },
        { id: 'm3', role: 'user', content: '求 sin(x)^2 的积分', images: [turnImg], createdAt: 3 },
        { id: 'm4', role: 'assistant', content: '用倍角公式降次：$\\sin^2 x = \\frac{1-\\cos 2x}{2}$。', createdAt: 4 },
        { id: 'm5', role: 'user', content: '那不定积分结果是多少？', createdAt: 5 },
        { id: 'm6', role: 'assistant', content: '结果为 $\\frac{x}{2} - \\frac{\\sin 2x}{4} + C$。', createdAt: 6 }
      ]
    })

    // 1. 识别并清理无效内容（m1 测试水句 + m2 空回复占位）
    const invalidIds = findInvalidMessageIds(vault.getRecord(rec.id)!.messages)
    expect(invalidIds).toContain('m1')
    expect(invalidIds).toContain('m2')
    expect(invalidIds).not.toContain('m3')

    const mentor = new MentorService(vault)
    const cleanRes = mentor.cleanupInvalidMessages(rec.id)
    expect(cleanRes.removedCount).toBe(2)
    expect(vault.getRecord(rec.id)!.messages).toHaveLength(4)

    // 2. 对话压缩（4 条浓缩为 1 条压缩摘要 + 最近 2 条原文）
    const settings = createDefaultSettings()
    const cmp = await compactRecordMessages(settings, vault.getRecord(rec.id)!, 2)
    expect(cmp.removedCount).toBe(2)
    expect(cmp.compactedMessages).toHaveLength(3)
    expect(cmp.compactedMessages[0].role).toBe('system')

    // 3. 单条删除同时回收该条消息独占的临时附图
    expect(fs.existsSync(vault.getAssetPath(turnImg))).toBe(true)
    vault.deleteRecordMessages(rec.id, ['m3'])
    expect(fs.existsSync(vault.getAssetPath(turnImg))).toBe(false)

    // 4. 单句重新生成：起本地 Mock OpenAI SSE 确认针对 m6 重新生成新回答
    const mockApi = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '重新生成后的精简答案：x/2 - sin(2x)/4 + C' } }] })}\n\n`
      )
      res.write('data: [DONE]\n\n')
      res.end()
    })
    await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', resolve))
    const port = (mockApi.address() as any).port
    try {
      settings.api.baseUrl = `http://127.0.0.1:${port}/v1`
      settings.api.apiKey = 'sk-regen'
      settings.api.enableMemoryTools = false
      vault.saveSettings(settings)

      await mentor.regenerateMessage(
        { requestId: 'req_regen', recordId: rec.id, targetMessageId: 'm6' },
        () => {}
      )
      const afterRegen = vault.getRecord(rec.id)!.messages
      const lastMsg = afterRegen[afterRegen.length - 1]
      expect(lastMsg.role).toBe('assistant')
      expect(lastMsg.content).toContain('重新生成后的精简答案')
    } finally {
      mockApi.close()
    }
  })

  it('右侧导师栏支持鼠标中键与数位板移动键 (pan) 快捷切换悬浮球', () => {
    const defaultBindings = resolvePenButtons(createDefaultSettings().canvas)
    // 默认：eraserButton=pan, middleButton=pan, rightButton=eraser
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'mouse', button: 1, buttons: 4 }, defaultBindings)).toBe(
      true
    )
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'mouse', button: 0, buttons: 1 }, defaultBindings)).toBe(
      false
    )
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'mouse', button: 2, buttons: 2 }, defaultBindings)).toBe(
      false
    )
    // 数位板笔：橡皮键/中键绑为 pan 时触发，右键绑为 eraser 时不触发
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 5, buttons: 32 }, defaultBindings)).toBe(true)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 0, buttons: 33 }, defaultBindings)).toBe(true)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 1, buttons: 4 }, defaultBindings)).toBe(true)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 2, buttons: 2 }, defaultBindings)).toBe(false)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 0, buttons: 1 }, defaultBindings)).toBe(false)

    // 当用户把笔的右键改成 pan、橡皮键改成 eraser 时自动跟随设置
    const customBindings = resolvePenButtons({
      penButtons: { rightButton: 'pan', eraserButton: 'eraser', middleButton: 'undo' }
    })
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 2, buttons: 2 }, customBindings)).toBe(true)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 5, buttons: 32 }, customBindings)).toBe(false)
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'pen', button: 1, buttons: 4 }, customBindings)).toBe(false)
    // 鼠标中键依然生效
    expect(shouldToggleFloatBallFromSidebar({ pointerType: 'mouse', button: 1, buttons: 4 }, customBindings)).toBe(true)
  })

  it('草稿独立隔离：画布贴图与导师卡片严格按 draftVersion 隔离，老数据默认归属 V1 且删除草稿同步清理重排', () => {
    const vault = makeTempVault()
    const base = vault.createRecord('circuits', '独立草稿回归测试')
    const rec = {
      ...base,
      draftVersionCount: 2,
      activeDraftVersion: 2,
      draftNames: { 1: '一刷', 2: '二刷' },
      strokes: [
        {
          id: 's_v1',
          layer: 'draft' as const,
          draftVersion: 1,
          color: '#000',
          baseWidth: 2,
          opacity: 1,
          points: [{ x: 1, y: 1, pressure: 0.5, t: 1 }]
        },
        {
          id: 's_v2',
          layer: 'draft' as const,
          draftVersion: 2,
          color: '#000',
          baseWidth: 2,
          opacity: 1,
          points: [{ x: 2, y: 2, pressure: 0.5, t: 2 }]
        },
        {
          id: 's_ann',
          layer: 'annotation' as const,
          draftVersion: 1,
          color: '#dc2626',
          baseWidth: 2,
          opacity: 1,
          points: [{ x: 3, y: 3, pressure: 0.5, t: 3 }]
        }
      ],
      canvasImages: [
        // 模拟老数据（无 draftVersion），应默认归属 V1
        { id: 'img_legacy_v1', x: 10, y: 10, width: 200, height: 100, assetName: 'a.png' },
        { id: 'img_v2', draftVersion: 2, x: 20, y: 20, width: 200, height: 100, assetName: 'b.png' }
      ],
      pinnedCards: [
        // 模拟老数据（无 draftVersion），应默认归属 V1
        { id: 'card_legacy_v1', x: 30, y: 30, width: 320, title: 'KCL 要点', markdown: '流入=流出', createdAt: 1 },
        { id: 'card_v2', draftVersion: 2, x: 40, y: 40, width: 320, title: 'V2 笔记', markdown: '网孔法', createdAt: 2 }
      ]
    }

    // V1 与 V2 的贴图和卡片互不串台
    expect(rec.canvasImages.filter((ci) => isItemInDraftVersion(ci, 1)).map((ci) => ci.id)).toEqual(['img_legacy_v1'])
    expect(rec.canvasImages.filter((ci) => isItemInDraftVersion(ci, 2)).map((ci) => ci.id)).toEqual(['img_v2'])
    expect(rec.pinnedCards.filter((c) => isItemInDraftVersion(c, 1)).map((c) => c.id)).toEqual(['card_legacy_v1'])
    expect(rec.pinnedCards.filter((c) => isItemInDraftVersion(c, 2)).map((c) => c.id)).toEqual(['card_v2'])

    // 删除草稿 V1 后，V1 的笔迹/贴图/卡片/标题全部清除，原 V2 顺移为 V1，红笔批注保留
    const afterDeleteV1 = removeDraftVersionFromRecord(rec, 1)
    expect(afterDeleteV1.draftVersionCount).toBe(1)
    expect(afterDeleteV1.activeDraftVersion).toBe(1)
    expect(afterDeleteV1.draftNames).toEqual({ 1: '二刷' })
    expect(afterDeleteV1.strokes.map((s) => `${s.id}:${s.draftVersion}`)).toEqual(['s_v2:1', 's_ann:1'])
    expect(afterDeleteV1.canvasImages.map((ci) => `${ci.id}:${getItemDraftVersion(ci)}`)).toEqual(['img_v2:1'])
    expect(afterDeleteV1.pinnedCards.map((c) => `${c.id}:${getItemDraftVersion(c)}`)).toEqual(['card_v2:1'])
  })

  it('科目独享工作区：各科目笔记标签严格隔离，支持历史中文科目名归一化与旧版全局标签自动分拣', () => {
    const vault = makeTempVault()
    const subjects = [
      ...DEFAULT_SUBJECTS,
      { id: 'subj_english', name: '考研英语', short: '英语', color: '#dc2626', pitfallHints: '' }
    ]
    const settings = createDefaultSettings()
    settings.subjects = subjects
    vault.saveSettings(settings)

    // 模拟历史记录中 AI 曾写入中文名 '电路分析'，应自动归一化到 'circuits'
    const c1 = vault.createRecord('电路分析', '电路分析 · 独立方程数')
    const c2 = vault.createRecord('circuits', '电路分析 · 戴维南')
    const e1 = vault.createRecord('subj_english', '英语 · 阅读长难句')

    expect(c1.subject).toBe('circuits')
    expect(vault.listRecords('circuits').map((r) => r.id).sort()).toEqual([c1.id, c2.id].sort())
    expect(vault.listRecords('subj_english').map((r) => r.id)).toEqual([e1.id])

    const allSummaries = vault.listRecords()
    // 旧版全局 openRecordIds 混合了电路和英语标签，应自动按科目分拣
    const migrated = reconcileSubjectTabs(null, allSummaries, subjects, [c1.id, e1.id, c2.id])
    expect(migrated.openTabsBySubject['circuits']).toEqual([c1.id, c2.id])
    expect(migrated.openTabsBySubject['subj_english']).toEqual([e1.id])

    // 切到英语科目：应选中英语独享记录，不出现电路记录
    expect(pickSubjectTargetRecordId(migrated, 'subj_english', allSummaries, subjects)).toBe(e1.id)
    // 切到尚无记录的高数科目：返回 null 以触发新建该科目空白演算页
    expect(pickSubjectTargetRecordId(migrated, 'calculus', allSummaries, subjects)).toBeNull()

    // 若用户显式把 c2 移到高数科目，ensureRecordInSubjectTabs 应自动从电路标签移除并放入高数标签
    const moved = ensureRecordInSubjectTabs(migrated, c2.id, 'calculus')
    expect(moved.openTabsBySubject['circuits']).toEqual([c1.id])
    expect(moved.openTabsBySubject['calculus']).toEqual([c2.id])

    // 关闭/删除标签只影响对应科目
    const removed = removeRecordFromSubjectTabs(moved, c1.id, 'circuits')
    expect(removed.openTabsBySubject['circuits']).toBeUndefined()
    expect(removed.openTabsBySubject['subj_english']).toEqual([e1.id])
  })

  it('性能优化回归：appendStrokes 增量去重追加与异步原子写盘不丢失且与 AI 消息正交', async () => {
    const vault = makeTempVault()
    const rec = vault.createRecord('circuits', '增量笔迹性能测试')

    const s1 = {
      id: 'stk_inc_1',
      layer: 'draft' as const,
      draftVersion: 1,
      color: '#1e293b',
      baseWidth: 2.6,
      opacity: 1,
      points: [
        { x: 10.12, y: 20.34, pressure: 0.5, t: 100 },
        { x: 15.56, y: 25.78, pressure: 0.6, t: 110 }
      ]
    }
    const s2 = {
      id: 'stk_inc_2',
      layer: 'draft' as const,
      draftVersion: 1,
      color: '#1e293b',
      baseWidth: 2.6,
      opacity: 1,
      points: [{ x: 30, y: 40, pressure: 0.5, t: 120 }]
    }

    const r1 = await vault.saveCanvasStateAsync(rec.id, { appendStrokes: [s1] })
    expect(r1?.ok).toBe(true)

    // 模拟重复发送 s1 同时追加 s2，应自动按 id 去重
    const r2 = await vault.saveCanvasStateAsync(rec.id, { appendStrokes: [s1, s2] }, { immediateFlush: true })
    expect(r2?.ok).toBe(true)

    // 新建一个干净的 VaultStore 从磁盘冷读，确认紧凑 JSON 已完整原子落盘
    const coldVault = new VaultStore(vault.rootDir)
    const reloaded = coldVault.getRecord(rec.id)!
    expect(reloaded.strokes.map((s) => s.id)).toEqual(['stk_inc_1', 'stk_inc_2'])
    expect(reloaded.strokes[0].points).toHaveLength(2)

    // 再测试队列中的异步写入可被 flushAllPendingWritesSync 同步刷盘
    const s3 = { ...s2, id: 'stk_inc_3' }
    await vault.saveCanvasStateAsync(rec.id, { appendStrokes: [s3] })
    vault.flushAllPendingWritesSync()
    const coldVault2 = new VaultStore(vault.rootDir)
    expect(coldVault2.getRecord(rec.id)!.strokes.map((s) => s.id)).toEqual(['stk_inc_1', 'stk_inc_2', 'stk_inc_3'])
  })
})
