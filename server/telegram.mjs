import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { askCompany } from './ask-company.mjs';
import { titleFrom } from './epics.mjs';
import { UserError } from './errors.mjs';
import { followUp } from './followup.mjs';
import { maskSecrets, shorten } from './guard.mjs';
import { inspect, integrate } from './integrate.mjs';
import { saveImages } from './owner-images.mjs';
import { ownerRequests } from './owner-requests.mjs';
import { quickTask } from './quick.mjs';

/**
 * Giao việc, duyệt và nhận tin qua Telegram. Bot là của riêng chủ (chủ tự tạo ở @BotFather); mã bot chỉ nhập được trên máy tính,
 * nằm trong data/telegram.json và không bao giờ trả ra giao diện. Bot chỉ nghe đúng MỘT cuộc trò chuyện riêng, đã ghép bằng mã một lần;
 * tin của mọi người khác bị bỏ qua, không trả lời. Lệnh chỉ đi một chiều từ chủ: nội dung kết quả của nhân viên không bao giờ được hiểu là lệnh.
 */

const FILE = 'telegram.json';
const PAIR_MS = 15 * 60_000;
const PAIR_TRIES = 5;
const MAX_FILE = 8 * 1024 * 1024;
const WAITING = 60;
const sleep = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Báo cáo Markdown thành tin nhắn dễ đọc: bỏ phần kỹ thuật, đề mục in đậm. */
export function chatText(md, max = 3300) {
  const cut = maskSecrets(String(md ?? '')).split(/^##\s*Chi tiết kỹ thuật/m)[0].trim();
  const short = cut.length > max ? `${cut.slice(0, max).replace(/\n[^\n]*$/, '')}\n…` : cut;
  return short.split('\n').map((line) => {
    const head = line.match(/^#{1,6}\s+(.*)$/);
    const text = esc((head ? head[1] : line).replace(/^\s*[-*]\s+/, '• ').replace(/`/g, '')).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    return head ? `<b>${text.replace(/<\/?b>/g, '')}</b>` : text;
  }).join('\n');
}

export class Telegram {
  /** `offices()`: các dự án đang mở, dự án chính đứng đầu: { id, name, cfg, store, runner, compare, learn }. */
  constructor({ dataDir, offices, api = 'https://api.telegram.org', log = () => {}, now = Date.now }) {
    Object.assign(this, { offices, api, log, now });
    this.file = path.join(dataDir, FILE);
    this.saved = {};
    try {
      this.saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch { /* chưa nối */ }
    this.waiting = new Map(); // mã → lời vừa nhắn, chờ chủ chọn cách giao
    this.replyTo = null; // đang chờ chủ gõ lời nhận xét cho một việc
    this.albums = new Map();
    this.abort = null;
    this.problem = null;
  }

  // ---- Nối và ngắt ----

  status() {
    const s = this.saved;
    return {
      on: Boolean(s.token), bot: s.bot ?? null, paired: Boolean(s.chat), who: s.who ?? null, problem: this.problem,
      code: s.token && !s.chat && s.pair && s.pair.until > this.now() ? s.pair.code : null,
    };
  }

  save(fields) {
    this.saved = { ...this.saved, ...fields };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  async connect(token) {
    const clean = String(token ?? '').trim();
    if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(clean)) throw new UserError('Mã bot chưa đúng. Chép nguyên dòng mã mà @BotFather gửi cho bạn.');
    this.stop();
    const before = this.saved;
    this.saved = { token: clean };
    try {
      const me = await this.call('getMe');
      this.save({ bot: me.username, offset: 0, pair: this.newPair() });
    } catch (err) {
      this.saved = before;
      this.start();
      throw new UserError(err.code === 401 || err.code === 404 ? 'Telegram không nhận mã bot này. Chép lại mã từ @BotFather.' : `Không nối được Telegram: ${err.message}`);
    }
    this.start();
    return this.status();
  }

  newPair() {
    return { code: String(crypto.randomInt(100_000, 1_000_000)), until: this.now() + PAIR_MS, tries: 0 };
  }

  repair() {
    if (!this.saved.token) throw new UserError('Chưa có mã bot.');
    this.save({ chat: null, who: null, pair: this.newPair() });
    return this.status();
  }

  disconnect() {
    this.stop();
    this.saved = {};
    this.waiting.clear();
    this.replyTo = null;
    fs.rmSync(this.file, { force: true });
    return this.status();
  }

  // ---- Gọi Telegram ----

  async call(method, body = {}, { timeout = 20_000, signal = null, form = null } = {}) {
    const limit = AbortSignal.timeout(timeout);
    let res;
    try {
      res = await fetch(`${this.api}/bot${this.saved.token}/${method}`, {
        method: 'POST', signal: signal ? AbortSignal.any([signal, limit]) : limit,
        ...(form ? { body: form } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch (err) {
      // Lỗi mạng của fetch có thể kèm địa chỉ có mã bot: không để lọt ra nhật ký.
      throw Object.assign(new Error('không có mạng hoặc Telegram không trả lời'), { aborted: Boolean(signal?.aborted), code: err.name });
    }
    const data = await res.json().catch(() => null);
    if (!data?.ok) throw Object.assign(new Error(data?.description ?? `lỗi ${res.status}`), { code: res.status, wait: data?.parameters?.retry_after });
    return data.result;
  }

  start() {
    if (this.abort || !this.saved.token) return;
    this.abort = new AbortController();
    void this.poll(this.abort.signal);
  }

  stop() {
    this.abort?.abort();
    this.abort = null;
  }

  async poll(signal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        const updates = await this.call('getUpdates', { offset: this.saved.offset ?? 0, timeout: 50, allowed_updates: ['message', 'callback_query'] }, { timeout: 70_000, signal });
        if (signal.aborted) return;
        failures = 0;
        this.problem = null;
        for (const u of updates) {
          this.save({ offset: u.update_id + 1 }); // ghi trước khi làm: lỡ tắt giữa chừng cũng không giao trùng một việc
          await this.receive(u).catch(async (err) => {
            if (!(err instanceof UserError)) this.log(`Lỗi xử lý tin Telegram: ${err.stack ?? err.message}`);
            await this.say(esc(err instanceof UserError ? err.message : 'Có lỗi, chưa làm được. Thử lại hoặc mở app nhé.')).catch(() => {});
          });
        }
      } catch (err) {
        if (signal.aborted) return;
        failures += 1;
        this.problem = err.code === 401 ? 'Mã bot không còn dùng được. Tạo mã mới ở @BotFather rồi nối lại.' : err.code === 409 ? 'Bot này đang được một chương trình khác dùng.' : `Đang mất kết nối với Telegram (${err.message}).`;
        await sleep(err.wait ? err.wait * 1000 : Math.min(60_000, 2000 * 2 ** Math.min(failures, 5)), signal);
      }
    }
  }

  say(html, buttons = null, extra = {}) {
    if (!this.saved.chat) return Promise.resolve(null);
    return this.call('sendMessage', {
      chat_id: this.saved.chat, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}), ...extra,
    });
  }

  // ---- Tin của chủ ----

  async receive(update) {
    const q = update.callback_query;
    const m = update.message;
    const chat = q ? q.message?.chat : m?.chat;
    const from = (q ?? m)?.from;
    if (!chat || chat.type !== 'private' || !from || from.is_bot) return undefined;
    if (!this.saved.chat) return this.pair(chat, from, m);
    if (chat.id !== this.saved.chat || from.id !== this.saved.chat) return undefined; // người lạ: im lặng
    if (q) return this.pressed(q);
    const text = String(m.text ?? m.caption ?? '').trim();
    if (/^\/(start|help|giupdo)\b/.test(text)) return this.help();
    if (/^\/(tinhhinh|status)\b/.test(text)) return this.overview();
    if (text.startsWith('/')) return this.say('Tôi chưa hiểu lệnh này. Cứ nhắn việc bạn muốn làm như bình thường, hoặc gõ /tinhhinh.');
    return this.gather(m, text);
  }

  async pair(chat, from, m) {
    const p = this.saved.pair;
    const code = String(m?.text ?? '').replace(/^\/start\s*/, '').trim();
    if (!p || p.until < this.now() || !/^\d{6}$/.test(code)) return undefined;
    if (code !== p.code) {
      const tries = p.tries + 1;
      this.save({ pair: tries >= PAIR_TRIES ? null : { ...p, tries } });
      return undefined;
    }
    this.save({ chat: chat.id, who: [from.first_name, from.last_name].filter(Boolean).join(' ').slice(0, 60), pair: null });
    await this.call('setMyCommands', { commands: [{ command: 'tinhhinh', description: 'Ai đang làm gì, có gì chờ bạn' }, { command: 'help', description: 'Cách dùng' }] }).catch(() => {});
    return this.help('Đã nối với công ty của bạn.');
  }

  help(first = null) {
    return this.say(`${first ? `<b>${first}</b>\n\n` : ''}Nhắn việc bạn muốn làm, kèm ảnh hoặc file nếu có. Tôi hỏi lại cách giao rồi mới làm.\nCó gì cần bạn duyệt, tôi nhắn ở đây.\n\n/tinhhinh xem ai đang làm gì.`);
  }

  /** Nhiều ảnh gửi một lượt tới thành nhiều tin: gom lại một nhịp rồi mới hỏi. */
  async gather(m, text) {
    const files = [];
    if (m.photo?.length) files.push({ id: m.photo.at(-1).file_id, size: m.photo.at(-1).file_size, image: true });
    if (m.document) files.push({ id: m.document.file_id, size: m.document.file_size, name: m.document.file_name ?? 'file', image: /^image\/(jpeg|png|webp)$/.test(m.document.mime_type ?? '') });
    if (!text && !files.length) return this.say('Tôi đọc được chữ, ảnh và file thôi. Bạn gõ lại giúp nhé.');
    if (!m.media_group_id) return this.take({ text, files });
    const group = this.albums.get(m.media_group_id);
    if (group) {
      group.files.push(...files);
      group.text ||= text;
      return undefined;
    }
    const fresh = { text, files };
    this.albums.set(m.media_group_id, fresh);
    setTimeout(() => {
      this.albums.delete(m.media_group_id);
      this.take(fresh).catch((err) => this.say(esc(err instanceof UserError ? err.message : 'Không nhận được ảnh, gửi lại giúp nhé.')).catch(() => {}));
    }, 1500).unref?.();
    return undefined;
  }

  async download(files) {
    const images = [];
    const docs = [];
    for (const f of files.slice(0, 10)) {
      if ((f.size ?? 0) > MAX_FILE) throw new UserError('File quá lớn (tối đa 8 MB).');
      const { file_path: at } = await this.call('getFile', { file_id: f.id });
      const res = await fetch(`${this.api}/file/bot${this.saved.token}/${at}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
      if (!res?.ok) throw new UserError('Không tải được file từ Telegram. Gửi lại giúp nhé.');
      const bytes = Buffer.from(await res.arrayBuffer());
      const type = bytes[0] === 0x89 ? 'png' : bytes.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : 'jpeg';
      if (f.image) images.push(`data:image/${type};base64,${bytes.toString('base64')}`);
      else docs.push({ name: f.name, data: bytes.toString('base64') });
    }
    return { images: images.slice(0, 5), docs: docs.slice(0, 5) };
  }

  async take({ text, files }) {
    const extra = files.length ? await this.download(files) : { images: [], docs: [] };
    const waiting = this.replyTo;
    if (waiting && waiting.until > this.now()) {
      this.replyTo = null;
      if (!text) throw new UserError('Bạn gõ kèm một câu nói cần sửa gì nhé.');
      return this.answer(waiting, text, extra);
    }
    if (!text) throw new UserError('Bạn gõ kèm một câu nói muốn làm gì nhé.');
    const office = this.offices()[0];
    if (!office) throw new UserError('Công ty chưa mở dự án nào. Mở app và chọn dự án trước.');
    const key = crypto.randomBytes(4).toString('hex');
    this.waiting.set(key, { text, ...extra, office: office.id });
    while (this.waiting.size > WAITING) this.waiting.delete(this.waiting.keys().next().value);
    const button = (label, act) => ({ text: label, callback_data: `g:${act}:${key}` });
    return this.say(`Việc này cho dự án <b>${esc(office.name)}</b>. Giao thế nào?`, [
      [button('Giám đốc lo hết', 'epic')], [button('Việc nhỏ, làm nhanh', 'quick')], [button('Chỉ hỏi', 'ask'), button('Để dành', 'idea')], [button('Thôi', 'no')],
    ]);
  }

  officeOf(id) {
    const found = this.offices().find((o) => o.id === id || shortId(o.id) === id);
    if (!found) throw new UserError('Dự án của việc này đang đóng. Mở nó trong app rồi thử lại.');
    return found;
  }

  // ---- Nút bấm ----

  async pressed(q) {
    await this.call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
    const clear = () => this.call('editMessageReplyMarkup', { chat_id: this.saved.chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    const [area, act, a, b] = String(q.data ?? '').split(':');
    if (area === 'g') {
      const w = this.waiting.get(a);
      await clear();
      if (!w) throw new UserError('Lời nhắn này cũ rồi. Bạn gửi lại giúp nhé.');
      if (act !== 'force') this.waiting.delete(a);
      if (act === 'no') return this.say('Đã bỏ.');
      return this.give(act, a, w);
    }
    const kind = { e: 'epic', j: 'job', t: 'task', q: 'question' }[area];
    if (!kind) return undefined;
    const office = this.officeOf(a);
    const id = Number(b);
    const { runner, store, cfg } = office;
    if (act === 'say') { // chờ chủ gõ lời
      this.replyTo = { until: this.now() + 15 * 60_000, kind, id, office: a, what: String(q.data).split(':')[4] ?? 'fix' };
      const ask = { fix: 'Bạn muốn sửa chỗ nào? Gõ (và gửi ảnh nếu có).', plan: 'Bạn muốn đổi gì trong kế hoạch?', reply: 'Bạn trả lời sao?' }[this.replyTo.what] ?? 'Bạn gõ nhé.';
      return this.say(ask, null, { reply_markup: { force_reply: true } });
    }
    await clear();
    if (kind === 'question') {
      const options = JSON.parse(store.getQuestion(id)?.options ?? '[]');
      const pick = options[Number(String(q.data).split(':')[4])];
      if (pick === undefined) throw new UserError('Câu hỏi này không còn chờ nữa.');
      runner.questions.answerOwner(id, { answer: pick });
      return this.say(`Đã trả lời: ${esc(pick)}`);
    }
    if (act === 'plan') { await runner.epics.approvePlan(id); return this.say('Đã duyệt kế hoạch. Các team bắt đầu làm.'); }
    if (act === 'ok') { await runner.epics.approveResult(id); await this.say('Đã duyệt kết quả.'); return this.offerIntegrate(office, kind, id); }
    if (act === 'no') { runner.epics.rejectResult(id, ''); return this.say('Đã ghi là không duyệt. Kết quả vẫn được giữ, chưa vào dự án.'); }
    if (act === 'in') {
      const done = await integrate({ store, projectRoot: cfg.projectRoot, kind, id });
      if (!done.ok) throw new UserError(done.error ?? 'Chưa đưa vào dự án được. Mở app để xem lý do.');
      return this.say('Đã đưa vào dự án. Muốn hoàn tác thì mở app.');
    }
    return undefined;
  }

  async give(act, key, w) {
    const { runner, store, cfg, learn } = this.officeOf(w.office);
    if (cfg.projectProblem) throw new UserError('Công ty chưa có dự án để làm. Mở app và thêm thư mục trước.');
    const images = () => saveImages(cfg.dataDir, w.images, w.docs);
    if (act === 'idea') {
      store.addIdea({ text: w.text.slice(0, 4000) });
      return this.say('Đã ghi vào Ý tưởng.');
    }
    if (act === 'ask') {
      askCompany(runner, { text: w.text, images: images() });
      return this.say('Đang tìm hiểu, có câu trả lời tôi nhắn.');
    }
    if (act === 'epic') {
      await runner.epics.create({ title: titleFrom(w.text), prompt: w.text, images: images() });
      return this.say('Giám đốc đã nhận. Có kế hoạch tôi gửi bạn duyệt.');
    }
    const res = await quickTask(runner, { prompt: w.text, images: images(), force: act === 'force' });
    if (res.big) {
      this.waiting.set(key, w);
      return this.say(`Việc này có vẻ không nhỏ. ${esc(res.why)}`, [[{ text: 'Giao cho Giám đốc', callback_data: `g:epic:${key}` }], [{ text: 'Vẫn giao thẳng', callback_data: `g:force:${key}` }]]);
    }
    this.waiting.delete(key);
    learn?.(w.text);
    return this.say(`<b>${esc(res.task.member)}</b> đã nhận: ${esc(res.task.title)}`);
  }

  async answer({ kind, id, office: at, what }, text, { images, docs }) {
    const { runner, cfg, learn } = this.officeOf(at);
    if (what === 'reply') {
      runner.questions.answerOwner(id, { answer: text });
      return this.say('Đã chuyển câu trả lời.');
    }
    if (what === 'plan') {
      runner.epics.rejectPlan(id, text);
      learn?.(text);
      return this.say('Giám đốc đang lập lại kế hoạch.');
    }
    await followUp(runner, { kind, id, text, images: saveImages(cfg.dataDir, images, docs) });
    learn?.(text);
    return this.say('Đã nhận, đang sửa tiếp trên bản đó.');
  }

  async overview() {
    const lines = [];
    for (const { name, store, runner } of this.offices()) {
      const running = store.tasksByStatus('running');
      const waiting = ownerRequests(store.listEpics(), store.listJobs(), store.listTasks(300));
      const snap = runner.snapshot();
      lines.push(`<b>${esc(name)}</b>`);
      lines.push(running.length ? running.slice(0, 8).map((t) => `• ${esc(t.member)}: ${esc(shorten(t.title, 70))}`).join('\n') : 'Không ai đang làm.');
      if (snap.queued) lines.push(`${snap.queued} việc đang chờ tới lượt.`);
      if (snap.pausedUntil > this.now()) lines.push(`Đang nghỉ chờ hạn mức tới ${new Date(snap.pausedUntil).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}.`);
      if (waiting.length) lines.push(`Chờ bạn: ${waiting.slice(0, 5).map((r) => esc(shorten(r.title, 60))).join('; ')}`);
      lines.push('');
    }
    return this.say(lines.join('\n').trim() || 'Công ty chưa mở dự án nào.');
  }

  // ---- Tin gửi cho chủ ----

  /** Theo dõi một dự án: chỉ nhắn khi một việc CHUYỂN sang trạng thái cần chủ hoặc vừa có kết quả. Trả về hàm thôi theo dõi. */
  watch(office) {
    const { runner, store } = office;
    const last = new Map();
    for (const e of store.listEpics()) last.set(`epic:${e.id}`, e.status);
    for (const j of store.listJobs()) last.set(`job:${j.id}`, j.status);
    for (const t of store.listTasks(500)) last.set(`task:${t.id}`, t.status);
    const on = (kind) => (row) => {
      const key = `${kind}:${row.id}`;
      const before = last.get(key);
      last.set(key, row.status);
      if (before === row.status || !this.saved.chat) return;
      this.report(office, kind, row).catch((err) => this.log(`Không nhắn được Telegram: ${err.message}`));
    };
    const handlers = { epic: on('epic'), job: on('job'), task: on('task') };
    for (const [name, fn] of Object.entries(handlers)) runner.on(name, fn);
    return () => { for (const [name, fn] of Object.entries(handlers)) runner.off(name, fn); };
  }

  async report(office, kind, row) {
    const { store, runner } = office;
    const at = shortId(office.id);
    const b = (text, data) => ({ text, callback_data: data });
    const title = `<b>${esc(shorten(maskSecrets(row.title), 150))}</b>`;
    const where = this.offices().length > 1 ? `\n<i>${esc(office.name)}</i>` : '';
    if (kind === 'epic') {
      if (row.status === 'awaiting_plan' && !row.approve_at) {
        return this.say(`Kế hoạch chờ bạn duyệt\n${title}${where}\n\n${chatText(row.plan_summary)}`, [[b('Duyệt kế hoạch', `e:plan:${at}:${row.id}`)], [b('Muốn đổi', `e:say:${at}:${row.id}:plan`)]]);
      }
      if (row.status === 'awaiting_result') {
        return this.say(`Kết quả chờ bạn duyệt\n${title}${where}\n\n${chatText(row.final_report)}`, [[b('Duyệt kết quả', `e:ok:${at}:${row.id}`)], [b('Sửa thêm', `e:say:${at}:${row.id}:fix`), b('Không duyệt', `e:no:${at}:${row.id}`)]]);
      }
      if (['attention', 'failed'].includes(row.status)) return this.say(`Cần bạn xem\n${title}${where}\n\n${esc(shorten(row.error ?? '', 500))}\n\nMở app để chọn cách xử lý.`);
      return undefined;
    }
    if (kind === 'job') {
      if (row.epic_id === null && ['attention', 'failed', 'awaiting_choice'].includes(row.status)) return this.say(`Cần bạn xem\n${title}${where}\n\nMở app để chọn cách xử lý.`);
      return undefined;
    }
    if (row.status === 'done' && row.kind === 'answer' && !row.subject_id) return this.say(`${title}${where}\n\n${chatText(row.result)}`);
    if (row.kind !== 'work') return undefined;
    if (row.status === 'waiting_answer' && row.ask_owner_id) {
      const q = store.getQuestion(row.ask_owner_id);
      const options = JSON.parse(q?.options ?? '[]');
      return this.say(`<b>${esc(row.member)}</b> hỏi bạn${where}\n\n${chatText(q?.text)}`, [...options.map((o, i) => [b(shorten(o, 60), `q:pick:${at}:${q.id}:${i}`)]), [b('Gõ câu trả lời', `q:say:${at}:${q.id}:reply`)]]);
    }
    if (row.job_id || row.epic_id) return undefined;
    if (row.status === 'failed') {
      if (runner.tech?.blockReason?.(row, { auto: true }) === null) return undefined; // Team Kỹ thuật còn đang cứu
      return this.say(`Việc bị lỗi\n${title}${where}\n\n${esc(shorten(row.error ?? '', 500))}\n\nMở app để chọn cách xử lý.`);
    }
    if (row.status !== 'done') return undefined;
    const root = row.follow_of ? JSON.parse(row.follow_of) : { kind: 'task', id: row.id };
    const letter = { epic: 'e', job: 'j', task: 't' }[root.kind];
    await this.say(`Xong\n${title}${where}\n\n${chatText(row.result, 1500)}`, [[b('Sửa thêm', `${letter}:say:${at}:${root.id}:fix`)]]);
    return this.offerIntegrate(office, root.kind, root.id);
  }

  async offerIntegrate(office, kind, id) {
    const info = await inspect({ store: office.store, projectRoot: office.cfg.projectRoot, kind, id });
    if (info.state !== 'ready') return undefined;
    return this.say(`Đưa bản này vào dự án? Sẽ vào nhánh <b>${esc(info.target)}</b> trên máy, chưa lên mạng.`, [[{ text: 'Đưa vào dự án', callback_data: `${{ epic: 'e', job: 'j', task: 't' }[kind]}:in:${shortId(office.id)}:${id}` }]]);
  }

  /** Ảnh trước và sau, gửi thành một cụm. */
  async pictures(office, kind, id) {
    if (!this.saved.chat) return;
    const s = await office.compare.status(kind, id);
    const shots = s.state === 'ready' ? s.pages.slice(0, 3).flatMap((p) => [['Trước', p.mobile?.before ?? p.desktop?.before], ['Sau', p.mobile?.after ?? p.desktop?.after]].filter(([, f]) => f).map(([when, f]) => ({ caption: `${when}: ${p.route === '/' ? 'trang chủ' : p.route}`, file: office.compare.image(kind, id, f) }))) : [];
    if (shots.length < 2) return;
    const form = new FormData();
    form.set('chat_id', String(this.saved.chat));
    form.set('media', JSON.stringify(shots.map((x, i) => ({ type: 'photo', media: `attach://p${i}`, caption: x.caption }))));
    shots.forEach((x, i) => form.set(`p${i}`, new Blob([fs.readFileSync(x.file)], { type: 'image/jpeg' }), `${i}.jpg`));
    await this.call('sendMediaGroup', null, { form, timeout: 60_000 });
  }
}

/** Nút của Telegram chỉ chứa được 64 byte, mã dự án có thể dài. */
const shortId = (id) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 10);
