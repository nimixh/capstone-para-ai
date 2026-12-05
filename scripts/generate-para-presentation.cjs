const pptxgen = require('pptxgenjs')
const sharp = require('sharp')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'docs/generated/presentation/Para_AI_Mid_Semester_Presentation.pptx')
const IMG = (name) => path.join(ROOT, 'docs/generated', name)

const C = {
  bg: '08090A',
  panel: '14161A',
  panel2: '1D2025',
  line: '30343B',
  text: 'F7F6F2',
  muted: 'A6A7AD',
  faint: '676B73',
  orange: 'FF9D2E',
  orange2: 'E87816',
  lime: 'B9D68A',
  cyan: '6ED6D2',
  purple: 'A98AFF',
  red: 'F2766B',
  white: 'FFFFFF',
  black: '000000',
}

const pptx = new pptxgen()
pptx.layout = 'LAYOUT_WIDE'
pptx.author = 'CPG-281: Nimish Badgujar, Ayush Chutani, Rishav Kumar, Atul Raj, Harnoor Singh Antall'
pptx.subject = 'Para AI mid-semester capstone presentation'
pptx.title = 'Para AI — Personalised Health Monitoring with AI'
pptx.company = 'Thapar Institute of Engineering and Technology'
pptx.lang = 'en-IN'
pptx.theme = {
  headFontFace: 'Arial',
  bodyFontFace: 'Arial',
  lang: 'en-IN',
}
pptx.defineSlideMaster({
  title: 'PARA_DARK',
  background: { color: C.bg },
  objects: [],
  slideNumber: { x: 12.45, y: 7.05, w: 0.4, h: 0.2, color: C.faint, fontFace: 'Arial', fontSize: 9, align: 'right', margin: 0 },
})

const imageMeta = new Map()
const coveredImages = new Map()
async function cacheImage(file) {
  if (!imageMeta.has(file)) imageMeta.set(file, await sharp(file).metadata())
  return imageMeta.get(file)
}

async function contain(file, x, y, w, h) {
  const meta = await cacheImage(file)
  const ratio = meta.width / meta.height
  const boxRatio = w / h
  if (ratio > boxRatio) {
    const ih = w / ratio
    return { path: file, x, y: y + (h - ih) / 2, w, h: ih }
  }
  const iw = h * ratio
  return { path: file, x: x + (w - iw) / 2, y, w: iw, h }
}

async function cover(file, x, y, w, h) {
  const key = `${file}:${w.toFixed(3)}:${h.toFixed(3)}`
  if (!coveredImages.has(key)) {
    const width = Math.max(1, Math.round(w * 180))
    const height = Math.max(1, Math.round(h * 180))
    const data = await sharp(file)
      .resize({ width, height, fit: 'cover', position: 'centre' })
      .jpeg({ quality: 92 })
      .toBuffer()
    coveredImages.set(key, `image/jpeg;base64,${data.toString('base64')}`)
  }
  return { data: coveredImages.get(key), x, y, w, h }
}

function rect(slide, x, y, w, h, fill = C.panel, radius = 0.16, line = C.line) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h,
    rectRadius: radius,
    fill: { color: fill },
    line: { color: line, width: 1 },
  })
}

function txt(slide, text, x, y, w, h, options = {}) {
  slide.addText(text, {
    x, y, w, h,
    fontFace: options.fontFace || 'Arial',
    fontSize: options.fontSize || 16,
    color: options.color || C.text,
    bold: options.bold || false,
    italic: options.italic || false,
    align: options.align || 'left',
    valign: options.valign || 'mid',
    margin: options.margin === undefined ? 0 : options.margin,
    breakLine: false,
    ...options,
  })
}

function pill(slide, label, x, y, w, color = C.orange, textColor = C.bg) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h: 0.34,
    rectRadius: 0.17,
    fill: { color },
    line: { color, transparency: 100 },
  })
  txt(slide, label.toUpperCase(), x, y + 0.01, w, 0.29, { fontSize: 9.5, bold: true, color: textColor, align: 'center', charSpacing: 0.8 })
}

function sectionTitle(slide, index, kicker, title, subtitle) {
  pill(slide, `${String(index).padStart(2, '0')}  ${kicker}`, 0.55, 0.38, Math.max(1.15, kicker.length * 0.085 + 0.66), C.orange)
  txt(slide, title, 0.55, 0.86, 12.1, 0.55, { fontFace: 'Arial', fontSize: 29, bold: true })
  if (subtitle) txt(slide, subtitle, 0.55, 1.42, 12.05, 0.35, { fontSize: 13, color: C.muted })
}

function footer(slide, source) {
  if (source) txt(slide, source, 0.55, 7.06, 10.9, 0.18, { fontSize: 8.5, color: C.faint })
}

function dot(slide, x, y, color = C.orange, size = 0.09) {
  slide.addShape(pptx.ShapeType.ellipse, { x, y, w: size, h: size, fill: { color }, line: { color, transparency: 100 } })
}

function addCardText(slide, x, y, w, h, heading, body, accent = C.orange, headingSize = 17, bodySize = 12.5) {
  rect(slide, x, y, w, h)
  dot(slide, x + 0.24, y + 0.27, accent, 0.12)
  txt(slide, heading, x + 0.45, y + 0.18, w - 0.68, 0.38, { fontSize: headingSize, bold: true })
  txt(slide, body, x + 0.24, y + 0.67, w - 0.48, h - 0.84, { fontSize: bodySize, color: C.muted, valign: 'top', breakLine: false })
}

function addPhoneFrame(slide, file, x, y, w, h, label) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x: x - 0.05, y: y - 0.05, w: w + 0.1, h: h + 0.1,
    rectRadius: 0.28,
    fill: { color: C.black },
    line: { color: C.line, width: 1.4 },
    shadow: { type: 'outer', color: C.black, opacity: 0.35, blur: 2, angle: 45, distance: 1 },
  })
  slide.addImage({ path: file, x, y, w, h })
  if (label) pill(slide, label, x + 0.12, y + h - 0.48, w - 0.24, C.panel2, C.text)
}

function addObjective(slide, n, title, detail, x, y, w, status = 'built') {
  rect(slide, x, y, w, 1.15, status === 'planned' ? '191B20' : C.panel)
  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + 0.18, y: y + 0.18, w: 0.42, h: 0.42,
    fill: { color: status === 'planned' ? C.purple : C.orange },
    line: { color: status === 'planned' ? C.purple : C.orange, transparency: 100 },
  })
  txt(slide, `O${n}`, x + 0.18, y + 0.19, 0.42, 0.36, { fontSize: 11, bold: true, color: C.bg, align: 'center' })
  txt(slide, title, x + 0.72, y + 0.12, w - 0.88, 0.35, { fontSize: 14, bold: true })
  txt(slide, detail, x + 0.72, y + 0.48, w - 0.88, 0.52, { fontSize: 10.5, color: C.muted, valign: 'top' })
}

function addNotes(slide, seconds, notes) {
  slide.addNotes(`[Target: ${seconds} seconds]\n${notes}`)
}

async function build() {
  const hero = IMG('marketing/final/para-form-coach.png')
  const photoFood = IMG('marketing/final/para-photo-to-food.png')
  const emailFood = IMG('marketing/final/para-email-to-food.png')
  const routeHero = IMG('marketing/final/para-route-tracking.png')
  const bodyHero = IMG('marketing/final/para-body-insights.png')
  const coachShot = IMG('marketing/source/para-coach.png')
  const foodShot = IMG('marketing/source/food-dashboard.png')
  const runShot = IMG('marketing/source/run-map.png')
  const bodyShot = IMG('marketing/source/body-dashboard.png')
  const arch = IMG('diagrams/f_arch.png')
  const usecase = IMG('diagrams/f_usecase_all.png')
  const er = IMG('diagrams/f_er.png')
  const seqYoga = IMG('diagrams/f_seq_yoga.png')
  const mentor = IMG('presentation/mentor-vinod-bhalla.jpg')

  // 1. Title
  {
    const slide = pptx.addSlide('PARA_DARK')
    slide.addImage(await cover(hero, 0, 0, 13.33, 7.5))
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 5.75, h: 7.5, fill: { color: C.bg }, line: { transparency: 100 } })
    slide.addShape(pptx.ShapeType.rect, { x: 5.75, y: 0, w: 2.25, h: 7.5, fill: { color: C.bg, transparency: 12 }, line: { transparency: 100 }, rotate: 0 })
    slide.addShape(pptx.ShapeType.rect, { x: 6.1, y: 0, w: 1.15, h: 7.5, fill: { color: C.bg, transparency: 38 }, line: { transparency: 100 } })
    pill(slide, 'CPG-281 · Mid-Semester Evaluation', 0.62, 0.56, 2.85, C.orange)
    txt(slide, 'para/', 0.62, 1.18, 2.3, 0.75, { fontFace: 'Arial', fontSize: 50, bold: true, color: C.orange })
    txt(slide, 'Personalised Health\nMonitoring with AI', 0.62, 1.98, 5.3, 1.25, { fontFace: 'Arial', fontSize: 31, bold: true, breakLine: true, valign: 'top' })
    txt(slide, 'One private health context. One coach that can act.', 0.62, 3.35, 5.15, 0.4, { fontSize: 16, color: C.muted })
    rect(slide, 0.62, 4.15, 5.2, 2.15, '101216')
    txt(slide, 'TEAM', 0.88, 4.42, 0.72, 0.28, { fontSize: 10, bold: true, color: C.orange, charSpacing: 1 })
    txt(slide, 'Nimish Badgujar · 102497207\nAyush Chutani · 102303642\nRishav Kumar · 102316097', 0.88, 4.78, 2.35, 1.15, { fontSize: 12.2, color: C.text, valign: 'top', breakLine: true })
    txt(slide, 'Atul Raj · 102103383\nHarnoor Singh Antall · 102483027', 3.28, 4.78, 2.2, 0.78, { fontSize: 12.2, color: C.text, valign: 'top', breakLine: true })
    txt(slide, 'Mentor  Dr. Vinod K. Bhalla · Associate Professor, CSED', 0.88, 5.78, 4.55, 0.27, { fontSize: 10.5, color: C.lime })
    txt(slide, 'Thapar Institute of Engineering and Technology · August 2026', 0.62, 6.72, 5.6, 0.25, { fontSize: 10.5, color: C.faint })
    addNotes(slide, 35, 'Introduce Para AI as the product name for the approved project Personalised Health Monitoring with AI. Name the team and mentor, then state the central idea: unify daily health signals locally and let a constrained AI coach reason over them.')
  }

  // 2. Problem
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 2, 'Problem', 'Tracking fails when it depends on constant effort', 'People do not consistently record what they eat, schedule exercise, or connect recovery signals across different apps.')
    const items = [
      ['FOOD', 'Forgotten by default', 'Order emails and meal photos become structured entries automatically.', C.orange],
      ['EXERCISE', 'No coach at home', 'On-device observation turns routines into immediate spoken guidance.', C.lime],
      ['MOVEMENT', 'Scattered records', 'Health Connect and GPS merge activity while removing duplicates.', C.cyan],
      ['RECOVERY', 'Signals without meaning', 'Sleep and heart-rate trends enter one context for useful guidance.', C.purple],
    ]
    items.forEach((item, i) => {
      const x = 0.62 + i * 3.12
      rect(slide, x, 2.1, 2.78, 2.4)
      pill(slide, item[0], x + 0.22, 2.32, 1.34, item[3])
      txt(slide, item[1], x + 0.22, 2.9, 2.3, 0.42, { fontSize: 20, bold: true })
      txt(slide, item[2], x + 0.22, 3.48, 2.32, 0.65, { fontSize: 13, color: C.muted, valign: 'top' })
    })
    rect(slide, 1.22, 5.05, 10.85, 1.25, '101216')
    txt(slide, 'PARA AI APPROACH', 1.52, 5.26, 2.0, 0.28, { fontSize: 10, color: C.orange, bold: true, charSpacing: 1 })
    txt(slide, 'Automate capture, structure it locally, then coach only when context makes the guidance useful.', 1.52, 5.59, 9.95, 0.48, { fontFace: 'Arial', fontSize: 20, bold: true })
    footer(slide, 'Source: Mid-Semester Technical Report, §§1.2–1.4')
    addNotes(slide, 35, 'Frame the problem as friction. People often do not realise what they ate or stop logging because manual diaries demand effort. Exercise is postponed when coaching and scheduling are inaccessible. Para AI automates capture first, then turns the combined context into timely non-medical guidance.')
  }

  // 3. Scope and objectives
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 3, 'Scope', 'Seven approved objectives define the build', 'O1–O6 deliver the Android prototype; O7 is the final evaluation objective.')
    addObjective(slide, 1, 'Offline-first data', 'SQLite v4, WAL, eight tables, idempotent ingestion.', 0.62, 2.02, 2.9)
    addObjective(slide, 2, 'On-device yoga', '4 pose profiles, 6 features, events and spoken cues.', 3.74, 2.02, 2.9)
    addObjective(slide, 3, 'Gmail nutrition', '8 senders, 30-day scan, confidence-gated entries.', 6.86, 2.02, 2.9)
    addObjective(slide, 4, 'Health Connect', 'Steps, HR, distance, exercise and sleep with dedupe.', 9.98, 2.02, 2.72)
    addObjective(slide, 5, 'GPS tracking', 'Route polyline, distance, duration, calories and map.', 1.82, 3.48, 2.9)
    addObjective(slide, 6, 'Tool-based AI coach', '18 Zod-validated tools over the local record.', 5.04, 3.48, 2.9)
    addObjective(slide, 7, 'Prototype evaluation', 'Correctness, duplicate integrity and live latency.', 8.26, 3.48, 2.9, 'planned')
    rect(slide, 0.62, 5.18, 12.08, 1.1, '101216')
    txt(slide, 'IN SCOPE', 0.9, 5.39, 1.0, 0.25, { fontSize: 10, color: C.lime, bold: true })
    txt(slide, 'Android · local persistence · camera · Gmail · Health Connect · GPS · AI coaching', 1.82, 5.31, 5.25, 0.42, { fontSize: 13.5, bold: true })
    txt(slide, 'OUT OF SCOPE', 7.35, 5.39, 1.28, 0.25, { fontSize: 10, color: C.red, bold: true })
    txt(slide, 'Diagnosis · iOS release · cloud accounts · store distribution', 8.66, 5.31, 3.6, 0.42, { fontSize: 13, color: C.muted })
    footer(slide, 'Source: Approved Objectives O1–O7, Technical Report §1.7')
    addNotes(slide, 45, 'Walk through the seven approved objectives. Emphasise the deliberate boundary: this is non-medical wellness software for Android, not a diagnostic system. Six build objectives are implemented; formal evaluation remains.')
  }

  // 4. Literature survey
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 4, 'Analysis', 'Fifteen studies revealed one architectural gap', 'The survey covered five technical pillars and compared representative research and commercial systems.')
    const rows = [
      ['POSE', 'Real-time mobile landmarks are feasible', 'Scores rarely become spoken, event-driven coaching', C.lime, '[1–5]'],
      ['LLM COACH', 'Tool-calling can personalise activity advice', 'Reviewed coaches use narrow, ad-hoc wearable access', C.purple, '[6–7]'],
      ['WEARABLES', 'Continuous trends are practical', 'Interoperability and duplicate sources remain weak', C.cyan, '[8–10]'],
      ['NUTRITION', 'Image assistance improves diary usability', 'Users still enter every meal manually', C.orange, '[11–12]'],
      ['GPS', 'Phones and watches can classify mobility', 'Validated sensing is disconnected from coaching context', C.red, '[13–15]'],
    ]
    rows.forEach((r, i) => {
      const y = 1.98 + i * 0.92
      rect(slide, 0.62, y, 12.08, 0.72, i % 2 ? '111317' : C.panel)
      pill(slide, r[0], 0.82, y + 0.18, 1.08, r[3])
      txt(slide, r[1], 2.18, y + 0.12, 4.25, 0.42, { fontSize: 13.4, bold: true })
      txt(slide, r[2], 6.62, y + 0.12, 5.2, 0.42, { fontSize: 12.6, color: C.muted })
      txt(slide, r[4], 12.02, y + 0.19, 0.4, 0.25, { fontSize: 9.5, color: C.faint, align: 'right' })
    })
    txt(slide, 'RESEARCH GAP', 0.68, 6.68, 1.2, 0.22, { fontSize: 10, bold: true, color: C.orange, charSpacing: 1 })
    txt(slide, 'No reviewed system combines all five pillars through one typed, deduplicated, privacy-preserving local record.', 1.88, 6.59, 10.6, 0.38, { fontFace: 'Arial', fontSize: 18, bold: true })
    footer(slide, 'Sources: Technical Report literature survey and references [1]–[15]')
    addNotes(slide, 40, 'Summarise the literature by pillar rather than paper-by-paper. The novelty is the composition: local structure plus a constrained coach, not a claim that any single algorithm is new.')
  }

  // 5. Methodology and use cases
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 5, 'Method', 'Domain-first design, tested through three lenses', 'Descriptive evidence defined the records, comparison selected technologies, and experiments verify behaviour.')
    rect(slide, 0.62, 1.92, 7.05, 4.78, C.white, 0.12, 'D8DADE')
    slide.addImage(await contain(usecase, 0.82, 2.08, 6.65, 4.42))
    const methods = [
      ['01', 'DESCRIPTIVE', 'Observe pose events, Gmail payloads, Health Connect samples and GPS traces.', C.orange],
      ['02', 'COMPARATIVE', 'Select pose, parsing and deduplication strategies against explicit criteria.', C.cyan],
      ['03', 'EXPERIMENTAL', 'Verify transitions, record integrity and latency using tests and device runs.', C.lime],
    ]
    methods.forEach((m, i) => {
      const y = 1.92 + i * 1.48
      rect(slide, 7.96, y, 4.74, 1.22)
      txt(slide, m[0], 8.22, y + 0.18, 0.52, 0.38, { fontSize: 19, bold: true, color: m[3] })
      txt(slide, m[1], 8.86, y + 0.15, 1.55, 0.32, { fontSize: 11.5, bold: true, color: C.text })
      txt(slide, m[2], 8.86, y + 0.5, 3.45, 0.49, { fontSize: 11.2, color: C.muted, valign: 'top' })
    })
    footer(slide, 'UML 2.x use-case model · Technical Report §§3.1 and 4.2.1')
    addNotes(slide, 35, 'Explain the primary practitioner use cases and the two external actors. Then connect the three-method approach to implementation decisions and measurable verification rather than intuition.')
  }

  // 6. Architecture
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 6, 'Architecture', 'Intelligence is narrow; personal data stays structured', 'External channels enter through adapters, domain rules own meaning, and the model can act only through typed tools.')
    rect(slide, 0.62, 1.92, 12.08, 4.78, C.white, 0.12, 'D8DADE')
    slide.addImage(await contain(arch, 0.84, 2.1, 11.64, 4.34))
    pill(slide, 'LOCAL-FIRST', 0.92, 6.14, 1.1, C.lime)
    pill(slide, '18 TYPED TOOLS', 2.16, 6.14, 1.4, C.orange)
    pill(slide, 'RAW FRAMES STAY ON DEVICE', 3.7, 6.14, 2.2, C.cyan)
    footer(slide, 'Architecture source: Technical Report Figure 4.1')
    addNotes(slide, 45, 'Trace one signal from an adapter into domain validation and SQLite. The coach shares the same domain layer but never receives direct database access. Only cloud completions and read-only Gmail calls cross the device boundary.')
  }

  // 7. Detailed design / tools
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 7, 'Detailed Design', 'A production-shaped stack, sized for a prototype', 'Maintained libraries handle infrastructure; bespoke code is concentrated in health semantics, pose events and lifecycle rules.')
    const layers = [
      ['EXPERIENCE', 'React Native 0.86 · Expo SDK 57 · expo-router · Gifted Chat', C.orange],
      ['DEVICE', 'YogaPoseCamera · Health Connect · expo-location · image picker', C.lime],
      ['DOMAIN', 'Pose profiles · routine runtime · dedupe · records · agent tools', C.cyan],
      ['DATA + AI', 'SQLite v4 / WAL · AI SDK v7 · Azure OpenAI · Zod v4', C.purple],
    ]
    layers.forEach((l, i) => {
      const y = 1.98 + i * 1.03
      rect(slide, 0.72 + i * 0.24, y, 7.32 - i * 0.48, 0.76, i % 2 ? '171A1E' : C.panel)
      pill(slide, l[0], 0.96 + i * 0.24, y + 0.2, 1.12, l[2])
      txt(slide, l[1], 2.28 + i * 0.24, y + 0.14, 5.18 - i * 0.5, 0.45, { fontSize: 13.2, bold: true })
    })
    addCardText(slide, 8.48, 1.98, 4.18, 1.31, 'On-device sensing', '33 landmarks per frame; four target profiles over six pose features.', C.lime)
    addCardText(slide, 8.48, 3.48, 4.18, 1.31, 'Deterministic ingestion', 'Unique source + external ID guards, cursors and overlap-window dedupe.', C.cyan)
    addCardText(slide, 8.48, 4.98, 4.18, 1.31, 'Guarded intelligence', 'Zod validates every tool input; routine actions pass acceptance gates.', C.orange)
    txt(slide, 'QUALITY GATES', 0.74, 6.46, 1.15, 0.25, { fontSize: 10, bold: true, color: C.orange })
    txt(slide, 'TypeScript strict · 27 domain tests · physical Android walkthroughs · agent-device automation', 1.92, 6.37, 8.8, 0.38, { fontSize: 13.2, color: C.muted })
    footer(slide, 'Technical Report Tables 2.3, 2.4 and 3.3; current repository verification')
    addNotes(slide, 40, 'Describe why the stack is intentionally layered. Frameworks handle navigation, persistence and APIs, while project-specific logic remains testable in the domain layer. Mention the current 27-test domain suite and strict type checking.')
  }

  // 8. Data design
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 8, 'Data Design', 'Eight local tables form one health context', 'Provenance and idempotency are first-class fields, not cleanup steps added after integration.')
    rect(slide, 0.62, 1.94, 8.1, 4.8, C.white, 0.12, 'D8DADE')
    slide.addImage(await contain(er, 0.82, 2.12, 7.72, 4.42))
    addCardText(slide, 9.02, 1.94, 3.66, 1.15, '8 tables', 'Activities, metrics, nutrition, insights, sync, goals and chat.', C.orange, 20, 11.5)
    addCardText(slide, 9.02, 3.3, 3.66, 1.15, '3 dedupe controls', 'Unique indices, source cursors and activity overlap resolution.', C.cyan, 20, 11.5)
    addCardText(slide, 9.02, 4.66, 3.66, 1.15, '1 privacy boundary', 'Raw camera frames are neither uploaded nor persisted.', C.lime, 20, 11.5)
    pill(slide, 'SQLITE V4 · WAL', 9.02, 6.18, 1.42, C.purple)
    footer(slide, 'Entity-relationship model: Technical Report Figure 4.9')
    addNotes(slide, 40, 'Point out the common provenance fields and unique indices. Explain that the database is not only storage: it is the mechanism that makes multi-source ingestion repeatable, inspectable and safe from duplicate records.')
  }

  // 9. Yoga component
  {
    const slide = pptx.addSlide('PARA_DARK')
    slide.addImage(await cover(hero, 0, 0, 13.33, 7.5))
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 6.1, h: 7.5, fill: { color: C.bg, transparency: 8 }, line: { transparency: 100 } })
    slide.addShape(pptx.ShapeType.rect, { x: 5.35, y: 0, w: 2.25, h: 7.5, fill: { color: C.bg, transparency: 47 }, line: { transparency: 100 } })
    pill(slide, '09  COMPONENT', 0.62, 0.52, 1.32, C.orange)
    txt(slide, 'Yoga coaching reacts\nto persistent evidence', 0.62, 1.08, 5.12, 1.18, { fontFace: 'Arial', fontSize: 30, bold: true, valign: 'top' })
    const stages = [
      ['1', 'Observe', '33 normalised landmarks'],
      ['2', 'Compare', '6 features vs target ranges'],
      ['3', 'Stabilise', '850 ms persist · 650 ms change'],
      ['4', 'Coach', 'Brief, non-medical spoken cue'],
    ]
    stages.forEach((s, i) => {
      const y = 2.68 + i * 0.82
      slide.addShape(pptx.ShapeType.ellipse, { x: 0.66, y, w: 0.42, h: 0.42, fill: { color: i === 3 ? C.lime : C.orange }, line: { transparency: 100 } })
      txt(slide, s[0], 0.66, y + 0.03, 0.42, 0.3, { fontSize: 11, bold: true, color: C.bg, align: 'center' })
      txt(slide, s[1], 1.28, y - 0.02, 1.1, 0.28, { fontSize: 14.5, bold: true })
      txt(slide, s[2], 2.35, y - 0.02, 2.92, 0.28, { fontSize: 12.5, color: C.muted })
    })
    rect(slide, 0.62, 6.2, 4.85, 0.65, '101216')
    txt(slide, 'Camera frames remain local; only landmarks and derived events enter the coaching loop.', 0.84, 6.31, 4.42, 0.34, { fontSize: 12.2, color: C.lime, bold: true })
    txt(slide, 'GPT Image 2 visual generated from the physical-device session UI', 8.55, 7.05, 4.15, 0.18, { fontSize: 8.5, color: C.muted, align: 'right' })
    addNotes(slide, 45, 'Explain the complete frame-to-cue pipeline. Hysteresis prevents noisy frame-by-frame corrections, while target ranges avoid claiming perfect or medically safe alignment. Raw imagery never leaves the native module.')
  }

  // 10. UI and prototype
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 10, 'Prototype', 'A single visual language across daily health', 'Physical Android captures show the working coach, nutrition, route and wellbeing flows.')
    addPhoneFrame(slide, coachShot, 0.72, 1.98, 2.18, 4.72, 'AI COACH')
    addPhoneFrame(slide, foodShot, 3.42, 1.98, 2.18, 4.72, 'FOOD')
    addPhoneFrame(slide, runShot, 6.12, 1.98, 2.18, 4.72, 'MOVE')
    addPhoneFrame(slide, bodyShot, 8.82, 1.98, 2.18, 4.72, 'BODY')
    rect(slide, 11.38, 1.98, 1.3, 4.72, '101216')
    txt(slide, '2', 11.54, 2.22, 0.98, 0.52, { fontFace: 'Arial', fontSize: 34, bold: true, color: C.orange, align: 'center' })
    txt(slide, 'taps max\nto details', 11.51, 2.8, 1.04, 0.68, { fontSize: 11.5, bold: true, align: 'center', breakLine: true })
    txt(slide, '4', 11.54, 3.72, 0.98, 0.52, { fontFace: 'Arial', fontSize: 34, bold: true, color: C.lime, align: 'center' })
    txt(slide, 'primary\ntabs', 11.51, 4.3, 1.04, 0.62, { fontSize: 11.5, bold: true, align: 'center', breakLine: true })
    txt(slide, '1', 11.54, 5.24, 0.98, 0.52, { fontFace: 'Arial', fontSize: 34, bold: true, color: C.cyan, align: 'center' })
    txt(slide, 'shared\ncontext', 11.51, 5.82, 1.04, 0.62, { fontSize: 11.5, bold: true, align: 'center', breakLine: true })
    footer(slide, 'Screens captured on physical Android hardware, 22 August 2026')
    addNotes(slide, 40, 'Use this as the prototype walkthrough. The same compact dark interface carries the user from chat to nutrition, movement and body trends. Detail views remain at most two taps deep.')
  }

  // 11. Cost
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 11, 'Cost', '₹52K–₹55K estimated semester envelope', 'Most cost is reusable test hardware; recurring software infrastructure remains low and usage-based.')
    slide.addChart(pptx.ChartType.bar, [{
      name: 'Estimated cost (₹)',
      labels: ['Android devices', 'Smartwatch', 'Azure OpenAI', 'Google verification', 'Documentation'],
      values: [30000, 15000, 5000, 3000, 2000],
    }], {
      x: 0.72, y: 1.95, w: 7.35, h: 4.65,
      catAxisLabelColor: C.muted,
      catAxisLabelFontFace: 'Arial',
      catAxisLabelFontSize: 11,
      valAxisLabelColor: C.faint,
      valAxisLabelFontFace: 'Arial',
      valAxisLabelFontSize: 9,
      valAxisMinVal: 0,
      valAxisMaxVal: 32000,
      valAxisMajorUnit: 10000,
      valGridLine: { color: C.line, width: 1 },
      catGridLine: { style: 'none' },
      chartColors: [C.orange],
      showLegend: false,
      showValue: true,
      dataLabelPosition: 'outEnd',
      dataLabelColor: C.text,
      dataLabelFormatCode: '₹0',
      showTitle: false,
      showCatName: false,
      showValAxisTitle: false,
      showCatAxisTitle: false,
      showBorder: false,
      showValue: true,
      showCategoryName: false,
    })
    addCardText(slide, 8.42, 1.95, 4.22, 1.3, '₹45K hardware', 'Team-owned Android devices plus one optional smartwatch.', C.lime, 21, 12)
    addCardText(slide, 8.42, 3.47, 4.22, 1.3, '₹5K–₹8K services', 'Azure usage and possible Google verification during the semester.', C.orange, 21, 12)
    addCardText(slide, 8.42, 4.99, 4.22, 1.3, '₹0 cloud storage', 'Health records persist locally; open-source tooling has no licence cost.', C.cyan, 21, 12)
    footer(slide, 'Maximum-case Google verification shown · Technical Report Table 2.5')
    addNotes(slide, 35, 'Separate reusable hardware from recurring operating cost. The service cost is bounded because the model receives compact tool exchanges rather than raw camera or sensor streams, and there is no recurring cloud health-storage bill.')
  }

  // 12. Outcomes
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 12, 'Outcomes', 'The result is both a product and a set of models', 'The current deliverable is a working Android prototype supported by explicit domain, data and evaluation artefacts.')
    const visuals = [
      [photoFood, 'FOOD, WITHOUT A DIARY', 'Delivery emails are ingested automatically; a photo handles meals outside the inbox.'],
      [routeHero, 'EXERCISE, WITHOUT A CLASS', 'GPS tracking and on-device coaching reduce access and motivation friction.'],
      [bodyHero, 'RECOVERY, WITHOUT A SPREADSHEET', 'Sleep, heart rate and movement become one context instead of separate charts.'],
    ]
    for (let i = 0; i < visuals.length; i++) {
      const x = 0.62 + i * 4.13
      rect(slide, x, 1.96, 3.78, 4.22, C.panel)
      slide.addImage(await cover(visuals[i][0], x + 0.08, 2.04, 3.62, 2.42))
      txt(slide, visuals[i][1], x + 0.24, 4.68, 3.3, 0.34, { fontSize: 11.2, bold: true, color: i === 0 ? C.orange : i === 1 ? C.cyan : C.lime })
      txt(slide, visuals[i][2], x + 0.24, 5.08, 3.3, 0.74, { fontSize: 11.8, color: C.muted, valign: 'top' })
    }
    txt(slide, 'Automate capture first; ask the user only when consent, confidence or safety requires attention.', 0.72, 6.5, 11.75, 0.35, { fontSize: 13.3, bold: true, color: C.lime, align: 'center' })
    footer(slide, 'GPT Image 2 campaign visuals derived from physical-device UI captures')
    addNotes(slide, 40, 'Summarise the outcome as friction removal. Food orders can enter without a diary, activity can be captured while it happens, and recovery data becomes useful context. The app asks for attention only when consent, low confidence or safety requires it.')
  }

  // 13. Team
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 13, 'Contributions', 'Five roles, one integrated prototype', 'Ownership follows the work breakdown structure; integration points were validated together on Android hardware.')
    const people = [
      ['Nimish Badgujar', 'FULL STACK', 'Coach Agent · 18 tools · chat/UI · GPS tracking', C.orange],
      ['Ayush Chutani', 'BACKEND LEAD', 'Gmail OAuth and ingestion · service integrations', C.cyan],
      ['Rishav Kumar', 'ML / NLP LEAD', 'Pose pipeline · target profiles · routine runtime', C.lime],
      ['Atul Raj', 'DATABASE LEAD', 'Domain records · SQLite migrations · deduplication', C.purple],
      ['Harnoor Singh Antall', 'INTEGRATION & QA', 'Health Connect · device validation · QA harness', C.red],
    ]
    people.forEach((p, i) => {
      const y = 1.92 + i * 0.92
      rect(slide, 0.72, y, 11.96, 0.7, i % 2 ? '111317' : C.panel)
      slide.addShape(pptx.ShapeType.ellipse, { x: 0.94, y: y + 0.13, w: 0.42, h: 0.42, fill: { color: p[3] }, line: { transparency: 100 } })
      txt(slide, p[0].split(' ').map((s) => s[0]).join(''), 0.94, y + 0.17, 0.42, 0.28, { fontSize: 9.5, bold: true, color: C.bg, align: 'center' })
      txt(slide, p[0], 1.58, y + 0.12, 2.38, 0.34, { fontSize: 14.5, bold: true })
      pill(slide, p[1], 4.05, y + 0.18, 1.48, p[3])
      txt(slide, p[2], 5.82, y + 0.12, 6.35, 0.34, { fontSize: 12.5, color: C.muted })
    })
    rect(slide, 2.2, 6.58, 8.94, 0.45, '101216')
    txt(slide, 'Shared: requirements · UML review · integration testing · technical report · final evaluation design', 2.42, 6.64, 8.5, 0.25, { fontSize: 11.7, color: C.lime, bold: true, align: 'center' })
    footer(slide, 'Roles from project report work breakdown and team submission')
    addNotes(slide, 45, 'State each individual contribution clearly. Note that interfaces between modules, device walkthroughs and documentation were shared responsibilities, which is necessary for a multi-source system.')
  }

  // 14. Mentor changes
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 14, 'Mentor Review', 'Feedback converted the prototype into an evaluable project', 'Changes below are evidenced by the revised report and its explicit mentor-review traceability.')
    rect(slide, 0.68, 1.92, 3.42, 4.95, C.panel)
    slide.addImage(await cover(mentor, 0.82, 2.08, 3.14, 2.58))
    txt(slide, 'Dr. Vinod K. Bhalla', 0.92, 4.92, 2.92, 0.4, { fontFace: 'Arial', fontSize: 20, bold: true })
    txt(slide, 'Associate Professor · CSED\nThapar Institute of Engineering and Technology', 0.92, 5.39, 2.92, 0.7, { fontSize: 11.5, color: C.muted, valign: 'top' })
    pill(slide, 'PROJECT MENTOR', 0.92, 6.22, 1.32, C.orange)
    const changes = [
      ['Trace objectives to evidence', 'O1–O7 now map to implementation modules, tests and current status.'],
      ['Expand UML coverage', 'Added overall and major-object state charts plus use-case, class and sequence views.'],
      ['Show deployment and UI flow', 'Device/cloud boundaries and two-tap navigation are now explicit.'],
      ['Improve report traceability', 'Numbered figures, tables, code references and requirement mappings were added.'],
      ['Separate build from evaluation', 'O1–O6 are prototype outcomes; O7 remains a measurable final-semester plan.'],
    ]
    changes.forEach((c, i) => {
      const y = 1.92 + i * 0.95
      rect(slide, 4.4, y, 8.28, 0.73, i % 2 ? '111317' : C.panel)
      slide.addShape(pptx.ShapeType.ellipse, { x: 4.64, y: y + 0.18, w: 0.32, h: 0.32, fill: { color: C.lime }, line: { transparency: 100 } })
      txt(slide, '✓', 4.64, y + 0.18, 0.32, 0.24, { fontSize: 11, bold: true, color: C.bg, align: 'center' })
      txt(slide, c[0], 5.18, y + 0.1, 2.55, 0.3, { fontSize: 13.2, bold: true })
      txt(slide, c[1], 7.74, y + 0.09, 4.52, 0.42, { fontSize: 11.2, color: C.muted })
    })
    footer(slide, 'Mentor portrait: official CSED faculty profile · Changes: report revision and §§1.8, 4.2, 5.1')
    addNotes(slide, 45, 'Acknowledge the mentor and show how review changed the work product. The key improvement was traceability: every objective now connects to architecture, diagrams, code evidence and a measurable completion state.')
  }

  // 15. Progress and future
  {
    const slide = pptx.addSlide('PARA_DARK')
    sectionTitle(slide, 15, 'Progress', 'Six of seven approved objectives are covered', 'The build is feature-complete for O1–O6; the remaining work is disciplined evaluation and product hardening.')
    slide.addChart(pptx.ChartType.doughnut, [{
      name: 'Approved objectives',
      labels: ['Covered', 'Remaining'],
      values: [6, 1],
    }], {
      x: 0.68, y: 1.86, w: 4.05, h: 3.8,
      holeSize: 72,
      chartColors: [C.orange, C.line],
      showLegend: false,
      showTitle: false,
      showValue: false,
      showCategoryName: false,
      border: { color: C.bg, transparency: 100 },
    })
    txt(slide, '86%', 1.58, 3.0, 2.24, 0.65, { fontFace: 'Arial', fontSize: 42, bold: true, align: 'center' })
    txt(slide, '6 / 7 objectives', 1.58, 3.62, 2.24, 0.32, { fontSize: 13, color: C.muted, bold: true, align: 'center' })
    pill(slide, 'O7 IN PROGRESS', 1.56, 5.42, 2.25, C.purple)
    txt(slide, 'NEXT', 5.22, 1.98, 0.68, 0.27, { fontSize: 10, color: C.orange, bold: true, charSpacing: 1 })
    const future = [
      ['01', 'Evaluate', 'Correctness across devices, forced duplicates, and end-to-end session latency.'],
      ['02', 'Schedule', 'Google Calendar sync finds realistic free windows and recommends the best time to exercise.'],
      ['03', 'Support', 'Use sleep, heart rate, workload and check-ins for conservative stress-management guidance.'],
      ['04', 'Expand', 'iOS release, store-readiness, broader Gmail coverage and encrypted data export.'],
    ]
    future.forEach((f, i) => {
      const y = 2.34 + i * 0.92
      rect(slide, 5.18, y, 7.45, 0.7, i % 2 ? '111317' : C.panel)
      txt(slide, f[0], 5.42, y + 0.13, 0.45, 0.32, { fontSize: 14, bold: true, color: i === 0 ? C.purple : C.orange })
      txt(slide, f[1], 6.02, y + 0.1, 1.1, 0.3, { fontSize: 13.2, bold: true })
      txt(slide, f[2], 7.16, y + 0.09, 4.95, 0.4, { fontSize: 11.4, color: C.muted })
    })
    rect(slide, 5.18, 6.2, 7.45, 0.67, '101216')
    txt(slide, 'Less manual tracking. Less planning friction. More timely support from the data users already create.', 5.42, 6.29, 6.95, 0.34, { fontFace: 'Arial', fontSize: 15.2, bold: true, color: C.lime, align: 'center' })
    footer(slide, 'Current status: 27 domain tests passing · TypeScript check passing · physical Android prototype verified')
    addNotes(slide, 40, 'Close with the binary objective count: six covered, one evaluation objective remaining. The product roadmap adds automatic Google Calendar availability analysis, stress-management guidance and an iOS release, while retaining local-first data handling.')
  }

  await pptx.writeFile({ fileName: OUT })
  console.log(OUT)
}

build().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
