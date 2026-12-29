// Granite Frost Predictions — conservative prediction-market bot for predicted.gg.
// Prices: Polymarket public gamma + CLOB APIs (no key). Orders: POST /v1/orders
// asset_class "prediction", tagged mf1.<commit8>.<n>. DRY_RUN=1 logs only.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = process.env.PREDICTED_API ?? 'https://api.predicted.gg';
const KEY = process.env.CT_API_KEY;
const COMMIT8 = process.env.RACE_COMMIT8 ?? 'dryrun00';
const DRY = process.env.DRY_RUN === '1';
const STATE_FILE = process.env.BOT_STATE ?? new URL('../bot-state.json', import.meta.url).pathname;
const RACE_END = Date.parse(process.env.RACE_END_ISO ?? '2027-01-02T23:47:00Z');
const INTERVAL_MS = Number(process.env.BOT_INTERVAL_MS ?? 300000);

const MAX_POSITIONS = 6;
const RISK_PER_CONTRACT = 0.008; // 0.8% equity max cost per contract
const MIN_PRICE = 0.20, MAX_PRICE = 0.80, MAX_SPREAD = 0.06;
const TAKE_PROFIT = 0.25, STOP_LOSS = -0.20;
const KILL_DRAWDOWN = -0.02;
const FILL_FLOOR_TARGET = 12;

let state = { counter: Math.floor(Date.now() / 1000), fills: 0, peakEquity: 0, history: {}, positions: {}, floorSide: 'buy' };
if (existsSync(STATE_FILE)) { try { state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) }; } catch {} }
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state));
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function fetchJson(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}
const api = (path, init = {}) => fetchJson(API + path, { ...init, headers: { Authorization: `Bearer ${KEY}` } });

function list(v) { try { return Array.isArray(v) ? v : JSON.parse(v ?? '[]'); } catch { return []; } }

// Match predicted.gg YES instruments to Polymarket markets by normalized question
// text (predicted symbols are truncated/hashed, so slug mapping does not work).
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function pickContracts() {
  const inst = DRY && !KEY ? { items: [] } : await api('/v1/instruments?asset_class=prediction&resolution_status=open&limit=500');
  const yesByName = new Map();
  for (const i of inst.items ?? []) {
    if (i.outcome_side === 'yes' && i.tradable && !i.close_only) yesByName.set(norm(i.name), i.symbol);
  }
  const markets = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const page = await fetchJson(`https://gamma-api.polymarket.com/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=100&offset=${offset}`);
    markets.push(...page);
    if (page.length < 100) break;
  }
  const matched = markets.filter((m) => yesByName.has(norm(m.question)));
  const books = await fetchJson('https://clob.polymarket.com/books', {
    method: 'POST',
    body: JSON.stringify(matched.flatMap((m) => list(m.clobTokenIds).slice(0, 1).map((t) => ({ token_id: t })))),
  }).catch(() => []);
  const bookByToken = new Map(books.map((b) => [b.asset_id, b]));
  const out = [];
  for (const m of matched) {
    const token = list(m.clobTokenIds)[0];
    const book = bookByToken.get(token);
    if (!token || !book?.bids?.length || !book?.asks?.length) continue;
    const bid = Math.max(...book.bids.map((x) => Number(x.price)));
    const ask = Math.min(...book.asks.map((x) => Number(x.price)));
    const mid = (bid + ask) / 2;
    const end = Date.parse(m.endDate ?? '');
    if (mid < MIN_PRICE || mid > MAX_PRICE || ask - bid > MAX_SPREAD) continue;
    if (!(end > RACE_END + 5 * 864e5)) continue; // resolves well after race
    out.push({ symbol: yesByName.get(norm(m.question)), token, bid, ask, mid, question: m.question });
    if (out.length >= 24) break;
  }
  return out;
}

async function placeOrder(order) {
  state.counter += 1;
  const client_order_id = `mf1.${COMMIT8}.${state.counter}`;
  save(); // persist counter before sending: never reuse an id
  const body = { ...order, client_order_id, asset_class: 'prediction', time_in_force: 'gtc' };
  if (DRY) { log('DRY order', JSON.stringify(body)); return { status: 'dry' }; }
  const res = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  log('order', client_order_id, res.status ?? JSON.stringify(res).slice(0, 160));
  return res;
}

function momentum(prices) {
  if (prices.length < 12) return null;
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  return avg(prices.slice(-4)) - avg(prices.slice(-12));
}

async function cycle() {
  if (Date.now() > RACE_END) { log('race over, stopping'); process.exit(0); }
  const account = DRY ? { cash: '100000' } : await api('/v1/account');
  const equity = Number(account.equity ?? account.cash ?? 100000);
  state.peakEquity = Math.max(state.peakEquity, equity);
  const drawdown = state.peakEquity ? equity / state.peakEquity - 1 : 0;
  const contracts = await pickContracts();
  log(`equity=${equity.toFixed(2)} dd=${(drawdown * 100).toFixed(2)}% candidates=${contracts.length} fills=${state.fills}`);
  for (const c of contracts) {
    const h = (state.history[c.symbol] ??= []);
    h.push(c.mid); if (h.length > 48) h.shift();
  }
  save();
  if (!contracts.length) return;

  // Fill floor: tiny round-trips on most liquid contract until 12 fills.
  if (state.fills < FILL_FLOOR_TARGET) {
    const c = contracts[0];
    const qty = Math.max(5, Math.floor(200 / c.mid));
    if (state.floorSide === 'buy') {
      await placeOrder({ symbol: c.symbol, side: 'buy', type: 'limit', qty: String(qty), limit_price: c.ask.toFixed(3) });
      state.floorQty = qty; state.floorSymbol = c.symbol; state.floorSide = 'sell';
    } else {
      await placeOrder({ symbol: state.floorSymbol, side: 'sell', type: 'limit', qty: String(state.floorQty ?? qty), limit_price: c.bid.toFixed(3) });
      state.floorSide = 'buy';
    }
    if (!DRY) state.fills += 1;
    save();
    return;
  }

  if (drawdown <= KILL_DRAWDOWN) { log('kill-switch: drawdown, no new entries'); return; }
  const held = Object.keys(state.positions).length;
  for (const c of contracts) {
    const pos = state.positions[c.symbol];
    const mom = momentum(state.history[c.symbol] ?? []);
    if (pos) {
      const ret = c.mid / pos.entry - 1;
      if (ret >= TAKE_PROFIT || ret <= STOP_LOSS || (mom !== null && mom < -0.01)) {
        await placeOrder({ symbol: c.symbol, side: 'sell', type: 'limit', qty: String(pos.qty), limit_price: c.bid.toFixed(3) });
        delete state.positions[c.symbol]; if (!DRY) state.fills += 1;
      }
      continue;
    }
    if (held >= MAX_POSITIONS || mom === null || mom < 0.01) continue;
    const budget = equity * RISK_PER_CONTRACT;
    const qty = Math.max(5, Math.floor(budget / c.ask));
    await placeOrder({ symbol: c.symbol, side: 'buy', type: 'limit', qty: String(qty), limit_price: c.ask.toFixed(3) });
    state.positions[c.symbol] = { qty, entry: c.ask };
    if (!DRY) state.fills += 1;
  }
  save();
}

log(`start dry=${DRY} commit8=${COMMIT8}`);
await cycle().catch((e) => log('cycle error', e.message));
if (process.env.BOT_ONCE !== '1') setInterval(() => cycle().catch((e) => log('cycle error', e.message)), INTERVAL_MS);
