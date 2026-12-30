import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPTH, HALF_W, layoutVillage, spotIn, walkAtHome, walkHome, walkToGate } from '../src/office/homes.ts';
import { layoutBuilding } from '../src/office/layout.ts';
import { OfficeSim } from '../src/office/sim.ts';
import { IDLE_VIEW } from '../src/office/status.ts';
import { CAR_LEN, makeTraffic, moveTraffic } from '../src/office/cars.ts';
import { garageCars, makeGarage, stepGarage } from '../src/office/garage.ts';
import { canCross, carLight, CYCLE, gateLight, WALK } from '../src/office/city.ts';

const team = (id, n) => ({
  id, name: `Team ${id}`, lead: `${id}1`,
  members: Array.from({ length: n }, (_, i) => ({ name: `${id}${i + 1}`, role: 'dev', title: 'Lập trình', model: 'sonnet', isLead: i === 0 })),
});
const board = { id: 'management', name: 'Ban giám đốc', lead: 'Hòa', members: [{ name: 'Hòa', role: 'director', title: 'Giám đốc', model: 'opus', isLead: true }] };
const teams = [board, ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => team(id, 6))];
const building = layoutBuilding(teams);
const village = layoutVillage(building.people, building.floors[0].walls);
const WORK = { ...IDLE_VIEW, status: 'working', activity: 'typing' };

const walls = building.floors[0].walls;
const inHouse = (h, x, z, pad = 0) => Math.abs(x - h.x) < HALF_W + pad && z < h.z + pad && z > h.z - DEPTH - pad;
/** Đi dọc một đường, gọi `each` ở từng bước nhỏ. */
const along = (path, each) => {
  for (let i = 1; i < path.length; i += 1) {
    const n = Math.max(Math.ceil(Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z) / 0.1), 1);
    for (let k = 0; k <= n; k += 1) each(path[i - 1].x + ((path[i].x - path[i - 1].x) * k) / n, path[i - 1].z + ((path[i].z - path[i - 1].z) * k) / n);
  }
};

const { city } = village;
const { hs, vs, box } = city;
const main = hs[city.main];
const onRoad = (x, z, pad = 0) => hs.some((h) => z > h.a - pad && z < h.b + pad) || vs.some((v) => x > v.a - pad && x < v.b + pad);

test('mỗi người đúng một nhà trong ô phố; nhà ở cả bốn phía, không chồng nhau, không đè công ty, đường hay vỉa hè', () => {
  assert.equal(new Set(village.houses.map((h) => h.name)).size, building.people.length);
  const sides = { bac: 0, nam: 0, tay: 0, dong: 0 };
  for (const a of village.houses) {
    assert.ok(!(a.x + HALF_W > walls.minX - 1 && a.x - HALF_W < walls.maxX + 1 && a.z > walls.minZ - 1 && a.z - DEPTH < walls.maxZ + 1), `nhà ${a.name} đè công ty`);
    for (const x of [a.x - HALF_W, a.x + HALF_W]) for (const z of [a.z - DEPTH, a.z]) assert.ok(!onRoad(x, z, WALK), `nhà ${a.name} đè đường hoặc vỉa hè`);
    for (const m of village.amenities) assert.ok(a.x + HALF_W < m.x0 || a.x - HALF_W > m.x1 || a.z < m.z0 || a.z - DEPTH > m.z1, `nhà ${a.name} đè ${m.kind}`);
    for (const b of village.houses) if (a !== b) assert.ok(Math.abs(a.x - b.x) > HALF_W * 2 + 1 || Math.abs(a.z - b.z) > DEPTH + 1.2, `${a.name} sát ${b.name}`);
    if (a.z < walls.minZ) sides.bac += 1;
    else if (a.z - DEPTH > main.b) sides.nam += 1;
    else if (a.x < walls.minX) sides.tay += 1;
    else sides.dong += 1;
  }
  assert.ok(Object.values(sides).every((n) => n >= 3), JSON.stringify(sides));
  assert.ok(village.amenities.length >= 3, 'có công viên và chỗ sinh hoạt chung');
  assert.equal((box.x1 - box.x0) % 2, 0, 'bề ngang chẵn mét thì cảnh lặp lại mới liền');
  assert.equal((box.z1 - box.z0) % 2, 0);
});

test('đường về nhà và đường đi làm chỉ đi trên vỉa hè, qua đường đúng vạch, không xuyên nhà ai', () => {
  const zebra = (x, z) => city.zebras.some((q) => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1);
  const check = (path, own) => along(path, (x, z) => {
    for (const h of village.houses) if (h !== own) assert.ok(!inHouse(h, x, z), `đường của ${own.name} xuyên nhà ${h.name}`);
    assert.ok(!(x > walls.minX && x < walls.maxX && z > walls.minZ && z < walls.maxZ), `đường của ${own.name} xuyên công ty`);
    if (onRoad(x, z)) assert.ok(zebra(x, z), `${own.name} băng qua đường ngoài vạch ở ${x.toFixed(1)}, ${z.toFixed(1)}`);
  });
  // Mỗi đoạn xuống lòng đường đều phải có đèn, đi chiều nào cũng vậy.
  const lit = (path) => { for (let i = 1; i < path.length; i += 1) if (onRoad((path[i].x + path[i - 1].x) / 2, (path[i].z + path[i - 1].z) / 2)) assert.ok(path[i].via, 'qua đường mà không có đèn'); else assert.ok(!path[i].via); };
  for (const h of village.houses) {
    const home = walkHome(village, h.name, village.gate);
    check(home, h);
    lit(home);
    assert.ok(inHouse(h, home.at(-1).x, home.at(-1).z));
    // Chỉ vào nhà qua cửa.
    along(home, (x, z) => { if (inHouse(h, x, z, -0.05)) assert.ok(Math.abs(x - h.x) < 0.3); });
    for (const spot of ['bed', 'sofa', 'desk', 'stove', 'hobby', 'yard']) {
      const back = walkToGate(village, h.name, spotIn(h, spot));
      check(back, h);
      lit(back);
      assert.deepEqual([back.at(-1).x, back.at(-1).z], [village.gate.x, village.gate.z]);
    }
  }
});

test('đèn giao thông: hai đường không bao giờ cùng xanh; người chỉ được qua khi xe đã đỏ', () => {
  for (let ts = 0; ts < CYCLE * 1000; ts += 50) {
    const [h, v] = [carLight('h', 4, ts), carLight('v', 4, ts)];
    assert.ok(h === 'red' || v === 'red', `${ts}: ${h} và ${v}`);
    for (const over of ['h', 'v']) if (canCross({ over, offset: 4, mid: false }, ts)) assert.equal(carLight(over, 4, ts), 'red');
    if (canCross({ over: 'h', offset: 4, mid: true }, ts)) assert.equal(gateLight(4, ts), 'red');
  }
});

test('trong nhà: đi từ chỗ này sang chỗ khác không ra khỏi nhà; ra sân thì qua cửa', () => {
  const spots = ['bed', 'sofa', 'desk', 'stove', 'hobby'];
  for (const h of village.houses.slice(0, 12)) {
    for (const a of spots) {
      for (const b of spots) along([spotIn(h, a), ...walkAtHome(h, spotIn(h, a), b)], (x, z) => assert.ok(inHouse(h, x, z, 0.05), `${h.name}: ${a} sang ${b}`));
      along([spotIn(h, a), ...walkAtHome(h, spotIn(h, a), 'yard')], (x, z) => { if (Math.abs(z - h.z) < 0.05) assert.ok(Math.abs(x - h.x) < 0.3); });
    }
  }
});

const run = (sim, from, ms, each) => {
  for (let ts = from; ts <= from + ms; ts += 100) {
    sim.step(ts, ts);
    each?.(ts);
  }
  return from + ms;
};

for (const floor of [0, 1]) {
  test(`tầng ${floor + 1}: ban đêm phần lớn người rảnh đi bộ về nhà; có việc thì quay lại bàn`, () => {
    const sim = new OfficeSim(building.floors[floor], true, village);
    let ts = run(sim, 1000, 5000);
    const before = sim.actors.filter((a) => a.place === 'home').length;
    assert.ok(before < sim.actors.length / 2, 'ban ngày đa số ở công ty');
    sim.setNight(true);
    let crossed = 0;
    ts = run(sim, ts + 100, 110_000, () => { crossed = Math.max(crossed, sim.actors.filter((a) => a.walking && sim.outside(a)).length); });
    const home = sim.actors.filter((a) => a.dest === 'home');
    assert.ok(crossed > 0, 'phải thấy người đi bộ ngoài đường');
    assert.ok(home.length > sim.actors.length * 0.35, `chỉ ${home.length} người về nhà`);
    assert.ok(home.length < sim.actors.length, 'vẫn có người trực');
    const who = home[0].spot.name;
    sim.setViews({ [who]: WORK });
    run(sim, ts + 100, 70_000);
    const a = sim.actors.find((x) => x.spot.name === who);
    assert.equal(a.place, 'desk');
    assert.deepEqual([a.x, a.z], [a.spot.x, a.spot.z]);
  });
}

test('đang trên đường về mà có việc thì quay đầu ngay; hết hạn mức thì người ở nhà cũng ra khu nghỉ', () => {
  const sim = new OfficeSim(building.floors[0], true, village);
  let ts = run(sim, 1000, 3000);
  sim.setNight(true);
  let walker = null;
  while (!walker) {
    ts = run(sim, ts + 100, 100);
    walker = sim.actors.find((a) => a.walking && a.dest === 'home' && a.place !== 'home' && sim.outside(a)) ?? null;
    assert.ok(ts < 120_000);
  }
  sim.setViews({ [walker.spot.name]: WORK });
  sim.step(ts + 100, ts + 100);
  assert.equal(walker.dest, 'desk');
  ts = run(sim, ts + 200, 40_000);
  assert.equal(walker.place, 'desk');
  sim.setBreak(ts + 3_600_000, ts);
  run(sim, ts + 100, 60_000);
  assert.ok(sim.actors.every((a) => a.place === 'lounge'));
});

test('người dùng tắt chuyển động thì không ai đi về nhà', () => {
  const sim = new OfficeSim(building.floors[0], false, village);
  sim.setNight(true);
  run(sim, 1000, 30_000);
  assert.ok(sim.actors.every((a) => a.place === 'desk'));
});

test('xe cộ: dừng đèn đỏ, không húc nhau, không đâm nhau ở ngã tư, không kẹt cứng, và không chạm người qua đường', () => {
  const lanes = makeTraffic(city);
  const sim = new OfficeSim(building.floors[0], true, village);
  sim.setNight(true);
  const W = box.x1 - box.x0;
  const mod = (a, n) => ((a % n) + n) % n;
  /** Khung chữ nhật của xe trong khu phố (khu lặp lại nên quy về một ô). */
  const boxOf = (lane, c) => {
    const period = lane.period;
    const start = lane.road === 'h' ? box.x0 : box.z0;
    const nose = start + mod(c.u * lane.dir - start, period);
    const tail = nose - lane.dir * CAR_LEN[c.kind];
    const [a, b] = [Math.min(nose, tail), Math.max(nose, tail)];
    return lane.road === 'h' ? { x0: a, x1: b, z0: lane.mid - 0.45, z1: lane.mid + 0.45 } : { x0: lane.mid - 0.45, x1: lane.mid + 0.45, z0: a, z1: b };
  };
  const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const went = new Map();
  let crossings = 0;
  assert.ok(W > 0 && lanes.length === (hs.length + vs.length) * 2);
  for (let i = 0; i < 4000; i += 1) {
    const ts = 1000 + i * 50;
    const before = lanes.map((l) => l.cars.map((c) => c.u));
    moveTraffic(lanes, 0.05, ts);
    sim.step(ts, ts);
    lanes.forEach((l, k) => l.cars.forEach((c, j) => went.set(c, (went.get(c) ?? 0) + c.u - before[k][j])));
    if (i % 4 || i < 400) continue; // hai chục giây đầu cho xe rải sẵn trong ngã tư chạy ra
    for (const l of lanes) l.cars.forEach((c, j) => { const lead = l.cars[(j + 1) % l.cars.length]; assert.ok(mod(lead.u - CAR_LEN[lead.kind] - c.u, l.span) < l.span - 1, 'xe chồng nhau'); });
    const flat = lanes.flatMap((l) => l.cars.map((c) => ({ road: l.road, r: boxOf(l, c) })));
    const down = flat.filter((x) => x.road === 'v');
    for (const x of flat) if (x.road === 'h') for (const y of down) assert.ok(!hit(x.r, y.r), `hai xe đâm nhau ở ngã tư lúc ${ts}`);
    for (const a of sim.actors) {
      if (!a.walking || !onRoad(a.x, a.z) || !sim.outside(a)) continue;
      crossings += 1;
      const me = { x0: a.x - 0.25, x1: a.x + 0.25, z0: a.z - 0.25, z1: a.z + 0.25 };
      for (const x of flat) assert.ok(!hit(x.r, me), `xe chạm ${a.spot.name} lúc ${ts}`);
    }
  }
  assert.ok(crossings > 5, 'phải có người qua đường');
  assert.ok([...went.values()].every((d) => d > 60), 'có xe kẹt cứng');
});

test('bãi đậu xe sát mặt đường: xe vào ra thật, không chạm xe trên đường, xe đang đậu hay người đi bộ', () => {
  const lot = village.amenities.find((a) => a.kind === 'parking');
  assert.ok(lot, 'có bãi đậu xe');
  const lanes = makeTraffic(city);
  const garage = makeGarage(city, lanes, lot);
  assert.ok(garage, 'bãi nối được ra đường');
  const sims = building.floors.map((f) => new OfficeSim(f, true, village));
  const mod = (a, n) => ((a % n) + n) % n;
  const corners = (c, pad = 0) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([i, k]) => {
    const [l, w] = [(CAR_LEN[c.kind] / 2 - pad) * i, (0.42 - pad) * k];
    return [c.x + Math.cos(c.a) * l - Math.sin(c.a) * w, c.z + Math.sin(c.a) * l + Math.cos(c.a) * w];
  });
  /** Hai khung chữ nhật xoay có chồng nhau không (phép chiếu lên bốn trục). */
  const hit = (a, b) => [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2].every((t) => {
    const span = (c) => { const v = corners(c, 0.04).map(([x, z]) => x * Math.cos(t) + z * Math.sin(t)); return [Math.min(...v), Math.max(...v)]; };
    const [[a0, a1], [b0, b1]] = [span(a), span(b)];
    return a0 < b1 && b0 < a1;
  });
  let [ins, outs, last] = [0, 0, null];
  for (let i = 0; i < 14_000; i += 1) {
    const ts = 1000 + i * 50;
    if (i % 3000 === 200) sims.forEach((s) => s.setNight(i % 6000 === 200));
    moveTraffic(lanes, 0.05, ts);
    const people = sims.flatMap((s) => { s.step(ts, ts); return s.actors.filter((a) => a.walking && s.outside(a)); });
    stepGarage(garage, 0.05, ts, () => !people.some((a) => a.z > garage.walk - 0.4 && a.z < garage.curb + 0.4 && Math.abs(a.x - garage.x) < 9));
    const leg = garage.move?.leg ?? null;
    if (leg !== last) {
      if (last === 'merge') outs += 1;
      if (last === 'park') ins += 1;
    }
    last = leg;
    if (i % 2) continue;
    const cars = garageCars(garage);
    for (const a of cars) for (const b of cars) if (a !== b) assert.ok(!hit(a, b), `chạm xe đang đậu lúc ${ts} (${leg})`);
    const moving = cars.find((c) => c.moving);
    if (!moving) continue;
    for (const c of garage.lane.cars) {
      if (c.held) continue;
      const nose = box.x0 + mod(-c.u - box.x0, garage.lane.span);
      if (Math.abs(nose - garage.x) < 9) assert.ok(!hit(moving, { kind: c.kind, x: nose + CAR_LEN[c.kind] / 2, z: garage.lane.mid, a: Math.PI }), `đâm xe trên đường lúc ${ts} (${leg})`);
    }
    for (const p of people) assert.ok(Math.hypot(p.x - moving.x, p.z - moving.z) > 1 || leg === 'hold', `chạm ${p.spot.name} lúc ${ts} (${leg})`);
  }
  assert.ok(ins >= 3 && outs >= 3, `vào ${ins}, ra ${outs}`);
});
