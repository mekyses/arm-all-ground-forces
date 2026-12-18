// Arm All Ground Forces.
//
// The game already has a per-soldier "Assign weapon" action: the colony roster calls
//   __sys.get('postArms').order(game, unit, gunKey)
// which checks the rules (the gun is in the armoury list and researched, a Militia Post Mk II is up, the soldier is
// not wounded / riding / already carrying it, the colony has the supply), sends the soldier to the nearest post to
// take the gun off the rack (paid in colony supply when drawn) and, in co-op, forwards it to the host.
// This mod adds a small panel that calls that same action for every Ground Forces soldier on the map, so there is
// no new rule and no new cost: it is the same button pressed once per soldier.
//
// Panel: shown only while you stand on a colony. Drag the header to move it. The "–" button (or Alt+G) collapses it to
// a narrow sliver; click the sliver, its arrow, or press Alt+G again to open it. Pick a gun, then
//   "Arm all"      every Ground Forces soldier on the map
//   "Arm selected" only the soldiers you have selected
// The game only pays for a gun when the soldier draws it, so before sending anyone the panel checks the colony
// supply against the list price (the workshop discount, if you have one, only makes the real price lower) and
// stops sending when the supply would run out. Soldiers the game refuses are counted by reason in the summary.

const isObj = (v) => v !== null && typeof v === 'object';
const PANEL_ID = 'player-armall';
const TICK_S = 0.5; // How often the panel's visibility and numbers are refreshed.

export default function setup(api) {
  try {
    install(api);
  } catch (err) {
    try {
      api.warn('arm-all not started:', err && err.message ? err.message : err);
    } catch (_) {
      /* stay silent */
    }
  }
}

function install(api) {
  let game = null;
  let acc = TICK_S;
  let panel = null;
  let gunSel = null;
  let infoEl = null;
  let statusEl = null;
  let lastKey = 'carbine';
  let built = false;
  let collapsed = false;
  let headEl = null;
  let titleEl = null;
  let bodyEl = null;
  let colBtn = null;
  let vertEl = null;
  const STORE_KEY = 'player.armall.collapsed';

  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const hasDom = () => typeof document !== 'undefined' && !!document.body;

  const sysPostArms = () => {
    try {
      const s = globalThis.__sys && typeof globalThis.__sys.get === 'function' ? globalThis.__sys.get('postArms') : null;
      return s && typeof s.order === 'function' ? s : null;
    } catch (_) {
      return null;
    }
  };

  const onColony = (g) => isObj(g) && isObj(g.fob) && isObj(g.fob.colony) && !!g.site;

  // Ground Forces soldiers currently on the map (the game's rule: a militia unit that is alive).
  const soldiers = (g, onlySelected) => {
    const pool = onlySelected ? (Array.isArray(g.selected) ? g.selected : []) : Array.isArray(g.units) ? g.units : [];
    const alive = pool.filter((u) => isObj(u) && u.militia && !u.dead && u.alive !== false);
    const gf = alive.filter((u) => u.groundForces);
    return gf.length ? gf : alive;
  };

  const guns = () => {
    const out = [];
    let gt = null;
    let wt = null;
    try {
      gt = api.getTable('GUNS');
      wt = api.getTable('WEAPONS');
    } catch (_) {
      /* tables unavailable */
    }
    if (!isObj(gt)) return out;
    for (const key of Object.keys(gt)) {
      const row = gt[key];
      if (!isObj(row) || (isObj(wt) && !wt[key])) continue;
      let name = key;
      let cls = '';
      try {
        name = String(row.name || (wt && wt[key] && wt[key].name) || key);
        cls = String(row.cls || (wt && wt[key] && wt[key].cls) || '');
      } catch (_) {
        /* keep the key */
      }
      out.push({ key, name, cls, cost: Math.max(0, Math.round(num(row.cost))) });
    }
    out.sort((a, b) => a.cls.localeCompare(b.cls) || a.cost - b.cost || a.name.localeCompare(b.name));
    return out;
  };

  const say = (g, text, kind = 'info', secs = 6) => {
    try {
      if (isObj(g) && typeof g.alert === 'function') g.alert(text, kind, secs);
    } catch (_) {
      /* a message is never worth a crash */
    }
  };

  const setStatus = (text) => {
    if (statusEl) statusEl.textContent = text;
  };

  // The whole job: send every soldier for the chosen gun through the game's own action.
  const armAll = (g, key, onlySelected) => {
    const sys = sysPostArms();
    if (!sys) return { err: 'The game\'s Assign weapon system was not found (postArms).' };
    const list = soldiers(g, onlySelected);
    if (!list.length) return { err: onlySelected ? 'No Ground Forces soldier is selected.' : 'No Ground Forces soldier on the map.' };

    const gt = api.getTable('GUNS');
    const cost = key === 'rifle' ? 0 : Math.max(0, Math.round(num(isObj(gt) && isObj(gt[key]) ? gt[key].cost : 0)));
    let budget = num(g.fob && g.fob.supply);
    let sent = 0;
    let noSupply = 0;
    const why = new Map();
    for (const u of list) {
      if (cost > 0 && budget < cost) {
        noSupply++;
        continue;
      }
      let r = null;
      try {
        r = sys.order(g, u, key, { quiet: true });
      } catch (e) {
        r = e && e.message ? String(e.message) : 'error';
      }
      if (r) why.set(String(r), (why.get(String(r)) || 0) + 1);
      else {
        sent++;
        budget -= cost;
      }
    }
    return { total: list.length, sent, noSupply, why, cost };
  };

  const summary = (name, res) => {
    const parts = [];
    parts.push(`${res.sent} of ${res.total} sent to the Militia Post for the ${name}`);
    if (res.noSupply) parts.push(`${res.noSupply} held back: not enough colony supply`);
    const top = [...res.why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    for (const [reason, n] of top) parts.push(`${n} refused: ${reason}`);
    return parts.join(' · ');
  };

  const press = (onlySelected) => {
    try {
      if (!game || !gunSel) return;
      const key = gunSel.value;
      if (!key) return setStatus('Pick a gun first.');
      lastKey = key;
      const res = armAll(game, key, onlySelected);
      if (res.err) {
        setStatus(res.err);
        say(game, res.err.toUpperCase(), 'warn', 4);
        return;
      }
      const g = guns().find((x) => x.key === key);
      const text = summary(g ? g.name : key, res);
      setStatus(text);
      say(game, ('ARM ALL: ' + text).toUpperCase(), res.sent ? 'info' : 'warn', 7);
      api.log('Arm All: ' + text);
    } catch (e) {
      api.warn('arm-all press:', e && e.message ? e.message : e);
    }
  };

  const mk = (tag, props, css) => {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    if (css) e.style.cssText = css;
    return e;
  };

  const build = () => {
    if (built || !hasDom()) return;
    built = true;
    const old = document.getElementById(PANEL_ID);
    if (old && old.remove) old.remove();

    panel = mk(
      'div',
      { id: PANEL_ID },
      'position:fixed;left:12px;top:120px;z-index:60;width:250px;background:rgba(12,14,16,.92);color:#d8d6c8;' +
        'border:1px solid #4a4d44;font:11px/1.35 Consolas,monospace;display:none;user-select:none;box-shadow:0 2px 10px rgba(0,0,0,.5)'
    );
    const head = mk(
      'div',
      {},
      'display:flex;align-items:center;justify-content:space-between;padding:5px 8px;background:#23261f;border-bottom:1px solid #4a4d44;cursor:move;letter-spacing:.08em;font-weight:bold'
    );
    titleEl = mk('span', { textContent: 'GROUND FORCES · ARM ALL' });
    colBtn = mk(
      'button',
      { textContent: '–', title: 'Collapse (Alt+G)' },
      'background:none;border:1px solid #6a7d52;color:#d8d6c8;font:inherit;width:20px;height:18px;line-height:14px;padding:0;cursor:pointer;margin-left:8px'
    );
    head.append(titleEl, colBtn);
    headEl = head;
    const body = mk('div', {}, 'padding:8px;display:flex;flex-direction:column;gap:6px');
    gunSel = mk('select', {}, 'width:100%;background:#15171a;color:#d8d6c8;border:1px solid #4a4d44;font:inherit;padding:3px');
    infoEl = mk('div', {}, 'color:#aeb0a2;min-height:2.7em');
    const row = mk('div', {}, 'display:flex;gap:6px');
    const btnCss = 'flex:1;background:#3a4a2c;color:#e8e6d6;border:1px solid #6a7d52;font:inherit;padding:5px 4px;cursor:pointer';
    const bAll = mk('button', { textContent: 'Arm all', title: 'Send every Ground Forces soldier on the map for this gun' }, btnCss);
    const bSel = mk('button', { textContent: 'Arm selected', title: 'Only the soldiers you have selected' }, btnCss);
    statusEl = mk('div', { textContent: 'Pick a gun, then press a button.' }, 'color:#c9c7a8;white-space:normal');
    row.append(bAll, bSel);
    body.append(gunSel, infoEl, row, statusEl);
    bodyEl = body;
    vertEl = mk('div', { textContent: 'ARM ALL' }, 'display:none;writing-mode:vertical-rl;padding:6px 0 8px;text-align:center;letter-spacing:.12em;font-weight:bold;color:#c9c7a8;cursor:pointer');
    panel.append(head, vertEl, body);
    document.body.appendChild(panel);

    bAll.addEventListener('click', () => press(false));
    bSel.addEventListener('click', () => press(true));
    gunSel.addEventListener('change', () => {
      lastKey = gunSel.value;
      refreshInfo();
    });

    colBtn.addEventListener('click', () => setCollapsed(!collapsed));
    vertEl.addEventListener('click', () => {
      if (collapsed) setCollapsed(false);
    });
    try {
      if (localStorage.getItem(STORE_KEY) === '1') setCollapsed(true);
    } catch (_) {
      /* storage not available: start open */
    }

    // Drag by the header. A press on the collapsed sliver that barely moves is a click and opens it.
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.target === colBtn) return;
      drag = { dx: e.clientX - panel.offsetLeft, dy: e.clientY - panel.offsetTop, x0: e.clientX, y0: e.clientY, moved: false };
      if (head.setPointerCapture && e.pointerId != null) head.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 4) drag.moved = true;
      panel.style.left = Math.max(0, Math.min(innerWidth - 60, e.clientX - drag.dx)) + 'px';
      panel.style.top = Math.max(0, Math.min(innerHeight - 40, e.clientY - drag.dy)) + 'px';
    });
    head.addEventListener('pointerup', () => {
      const wasClick = drag && !drag.moved;
      drag = null;
      if (wasClick && collapsed) setCollapsed(false);
    });
    head.addEventListener('pointercancel', () => {
      drag = null;
    });
  };

  const setCollapsed = (v) => {
    collapsed = !!v;
    if (!panel || !bodyEl) return;
    bodyEl.style.display = collapsed ? 'none' : 'flex';
    titleEl.style.display = collapsed ? 'none' : '';
    vertEl.style.display = collapsed ? 'block' : 'none';
    panel.style.width = collapsed ? '26px' : '250px';
    headEl.style.padding = collapsed ? '4px 2px' : '5px 8px';
    headEl.style.justifyContent = collapsed ? 'center' : 'space-between';
    headEl.style.borderBottom = collapsed ? 'none' : '1px solid #4a4d44';
    colBtn.textContent = collapsed ? '▸' : '–';
    colBtn.style.marginLeft = collapsed ? '0' : '8px';
    colBtn.title = collapsed ? 'Expand (Alt+G)' : 'Collapse (Alt+G)';
    try {
      localStorage.setItem(STORE_KEY, collapsed ? '1' : '0');
    } catch (_) {
      /* not remembered: fine */
    }
  };

  // Alt+G opens or closes the sliver while the panel is showing. The modifier keeps it clear of the game's own keys.
  try {
    if (typeof addEventListener === 'function') {
      addEventListener(
        'keydown',
        (e) => {
          try {
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG' && panel && panel.style.display !== 'none') {
              setCollapsed(!collapsed);
              e.preventDefault();
              e.stopPropagation();
            }
          } catch (_) {
            /* ignore */
          }
        },
        true
      );
    }
  } catch (_) {
    /* no keyboard support here */
  }

  let filled = false;
  const fillGuns = () => {
    if (filled || !gunSel) return;
    const list = guns();
    if (!list.length) return;
    filled = true;
    let group = null;
    let cls = null;
    for (const g of list) {
      if (g.cls !== cls) {
        cls = g.cls;
        group = mk('optgroup', { label: cls ? cls.toUpperCase() : 'OTHER' });
        gunSel.appendChild(group);
      }
      group.appendChild(mk('option', { value: g.key, textContent: `${g.name} · ${g.cost ? g.cost + ' supply' : 'free'}` }));
    }
    gunSel.value = list.some((g) => g.key === lastKey) ? lastKey : list[0].key;
  };

  const refreshInfo = () => {
    if (!infoEl || !game) return;
    const key = gunSel && gunSel.value;
    const g = guns().find((x) => x.key === key);
    const all = soldiers(game, false).length;
    const sel = soldiers(game, true).length;
    const supply = Math.floor(num(game.fob && game.fob.supply));
    const cost = g ? (g.key === 'rifle' ? 0 : g.cost) : 0;
    infoEl.textContent = `${all} on the map · ${sel} selected\nSupply ${supply} · ${cost} each`;
    infoEl.style.whiteSpace = 'pre-line';
  };

  const tick = (g, dt) => {
    acc += typeof dt === 'number' && dt > 0 ? dt : 0;
    if (acc < TICK_S) return;
    acc = 0;
    game = isObj(g) ? g : game;
    if (!hasDom()) return;
    if (!built) build();
    if (!panel) return;
    const show = onColony(game) && !!sysPostArms();
    panel.style.display = show ? 'block' : 'none';
    if (!show) return;
    fillGuns();
    refreshInfo();
  };

  // Two hooks drive the panel's refresh, because it is cheap and harmless to run from either. update(game, dt) is
  // the normal one; campaignUpdate(c, dt, game) is a fallback that other mods of this game rely on.
  api.registerSystem({
    name: 'armall',
    update: (g, dt) => {
      try {
        tick(g, dt);
      } catch (e) {
        api.warn('arm-all (update):', e && e.message ? e.message : e);
      }
    },
    campaignUpdate: (c, dt, g) => {
      try {
        if (isObj(g)) tick(g, dt);
        else if (panel && !onColony(game)) panel.style.display = 'none';
      } catch (e) {
        api.warn('arm-all (campaignUpdate):', e && e.message ? e.message : e);
      }
    },
  });
  api.log('Arm All Ground Forces loaded.');
}
