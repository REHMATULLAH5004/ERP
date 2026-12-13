// ============================================
// STAFF CHAT -- small chat bubble on every screen
// ============================================
// A round button in the bottom-right corner (drag it if it covers something;
// the spot is remembered on this computer). Click it to open a small window:
//   * "Team chat"  -- one room everybody can read and write in
//   * a list of colleagues -- click one for a private chat
// A red number on the bubble shows unread messages, with a short beep when a
// new one arrives. Everything is stored in Supabase (tables chat_messages and
// chat_reads, see sql/chat_migration.sql) so the history is kept and is
// the same on every computer. Messages arrive instantly through Realtime,
// with a 30 second refresh as a safety net.
//
// Started from app.js after login: window.initStaffChat().
// If the chat tables are not installed yet the bubble simply does not appear.
// ============================================

window.initStaffChat = async function initStaffChat() {
    if (window.__staffChatInit) return;
    window.__staffChatInit = true;
    if (typeof supabaseClient === 'undefined') return;

    const GROUP = 'group';
    const PAGE = 80;
    let me = null;                 // { id, name }
    let directory = [];            // [{ user_id, name, role }]
    const online = new Set();
    const unread = {};             // room -> count
    const lastMsg = {};            // room -> latest message seen
    const cache = {};              // room -> Map(id -> message), oldest first when sorted
    const hasMore = {};            // room -> bool (older messages exist)
    let current = null;            // { room, title, peerId } while a conversation is open
    let open = false;
    let audioCtx = null;

    // ---------- who am I ----------
    try {
        const { data } = await supabaseClient.auth.getSession();
        const u = data && data.session && data.session.user;
        if (!u) return;
        me = { id: u.id, name: (window.currentUserName || u.email || 'User') };
    } catch (e) { return; }

    // ---------- helpers ----------
    const dmRoom = (a, b) => 'dm:' + [a, b].sort().join(':');
    function h(tag, attrs, kids) {
        const n = document.createElement(tag);
        if (attrs) for (const k in attrs) {
            if (k === 'class') n.className = attrs[k];
            else if (k === 'text') n.textContent = attrs[k];
            else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
            else n.setAttribute(k, attrs[k]);
        }
        (kids || []).forEach(c => { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
        return n;
    }
    const pad = n => String(n).padStart(2, '0');
    const hhmm = iso => { const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
    function dayLabel(iso) {
        const d = new Date(iso), t = new Date();
        const same = (a, b) => a.toDateString() === b.toDateString();
        const y = new Date(); y.setDate(t.getDate() - 1);
        if (same(d, t)) return 'Today';
        if (same(d, y)) return 'Yesterday';
        return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
    }
    function shortTime(iso) {
        const d = new Date(), m = new Date(iso);
        return d.toDateString() === m.toDateString() ? hhmm(iso) : m.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    }
    function initials(name) {
        const p = String(name || '?').trim().split(/\s+/);
        return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
    }
    const nameOf = id => { const p = directory.find(x => x.user_id === id); return p ? p.name : 'Colleague'; };
    function beep() {
        try {
            audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
            const o = audioCtx.createOscillator(), g = audioCtx.createGain();
            o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.06;
            o.connect(g); g.connect(audioCtx.destination);
            o.start(); o.stop(audioCtx.currentTime + 0.12);
        } catch (e) { /* browsers block sound until the first click on the page */ }
    }
    const totalUnread = () => Object.values(unread).reduce((a, b) => a + b, 0);

    // ---------- the colleague list (also proves the chat tables exist) ----------
    try {
        const { data, error } = await supabaseClient.rpc('chat_directory');
        if (error) throw error;
        directory = data || [];
    } catch (e) {
        console.warn('Staff chat not available (database tables not installed yet?):', e && e.message ? e.message : e);
        return;
    }

    // ---------- styles ----------
    const css = document.createElement('style');
    css.textContent = `
    .sc-bubble{position:fixed;right:20px;bottom:20px;width:54px;height:54px;border-radius:50%;background:#2563eb;color:#fff;border:none;cursor:pointer;z-index:1500;box-shadow:0 6px 18px rgba(15,23,42,.35);display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none}
    .sc-bubble:hover{background:#1d4ed8}
    .sc-bubble svg{width:26px;height:26px;pointer-events:none}
    .sc-bubble.sc-ring{animation:scRing 1s ease-in-out 3}
    @keyframes scRing{0%,100%{transform:scale(1)}50%{transform:scale(1.16)}}
    .sc-badge{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#ef4444;color:#fff;font:700 12px/20px 'Segoe UI',Arial,sans-serif;text-align:center;border:2px solid #fff;box-sizing:content-box;display:none}
    .sc-panel{position:fixed;width:340px;height:480px;background:#fff;border-radius:14px;box-shadow:0 12px 40px rgba(15,23,42,.35);z-index:1501;display:none;flex-direction:column;overflow:hidden;font:14px 'Segoe UI','Helvetica Neue',Arial,sans-serif;color:#0f172a;border:1px solid #d6e2ee}
    .sc-panel.sc-open{display:flex}
    .sc-head{background:#0f4fa8;color:#fff;padding:10px 12px;display:flex;align-items:center;gap:10px;flex:none}
    .sc-head .sc-title{font-weight:700;font-size:15px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sc-head .sc-sub{font-weight:400;font-size:11px;opacity:.85;display:block}
    .sc-icon{background:transparent;border:none;color:#fff;cursor:pointer;font-size:20px;line-height:1;padding:2px 6px;border-radius:6px}
    .sc-icon:hover{background:rgba(255,255,255,.18)}
    .sc-list{flex:1;overflow-y:auto;background:#f8fafc}
    .sc-sec{padding:8px 14px 4px;font-size:11px;font-weight:700;letter-spacing:.06em;color:#64748b;text-transform:uppercase}
    .sc-row{display:flex;align-items:center;gap:10px;padding:9px 14px;cursor:pointer;background:#fff;border-bottom:1px solid #eef2f7}
    .sc-row:hover{background:#eff6ff}
    .sc-av{width:38px;height:38px;border-radius:50%;background:#dbeafe;color:#1d4ed8;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none;position:relative;font-size:14px}
    .sc-av.sc-team{background:#0f4fa8;color:#fff}
    .sc-dot{position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:50%;background:#94a3b8;border:2px solid #fff}
    .sc-dot.sc-on{background:#22c55e}
    .sc-mid{flex:1;min-width:0}
    .sc-nm{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sc-pv{font-size:12px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sc-meta{display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex:none}
    .sc-tm{font-size:11px;color:#94a3b8}
    .sc-un{background:#ef4444;color:#fff;border-radius:10px;font-size:11px;font-weight:700;min-width:18px;height:18px;line-height:18px;text-align:center;padding:0 5px}
    .sc-msgs{flex:1;overflow-y:auto;padding:10px 12px;background:#f1f5f9;display:flex;flex-direction:column;gap:4px}
    .sc-day{align-self:center;font-size:11px;color:#64748b;background:#e2e8f0;border-radius:10px;padding:2px 10px;margin:8px 0 4px}
    .sc-m{max-width:80%;padding:6px 10px;border-radius:12px;background:#fff;align-self:flex-start;box-shadow:0 1px 1px rgba(15,23,42,.08);word-break:break-word;white-space:pre-wrap}
    .sc-m.sc-mine{align-self:flex-end;background:#2563eb;color:#fff}
    .sc-m .sc-who{display:block;font-size:11px;font-weight:700;color:#0f4fa8;margin-bottom:1px}
    .sc-m .sc-t{display:block;font-size:10px;opacity:.65;text-align:right;margin-top:2px}
    .sc-more{align-self:center;background:#fff;border:1px solid #cbd5e1;color:#334155;border-radius:14px;padding:3px 12px;font-size:12px;cursor:pointer}
    .sc-empty{margin:auto;color:#94a3b8;text-align:center;font-size:13px;padding:20px}
    .sc-form{display:flex;gap:8px;padding:8px;border-top:1px solid #e2e8f0;background:#fff;flex:none;align-items:flex-end}
    .sc-form textarea{flex:1;resize:none;border:1px solid #cbd5e1;border-radius:10px;padding:8px 10px;font:inherit;max-height:90px;min-height:36px;outline:none}
    .sc-form textarea:focus{border-color:#2563eb}
    .sc-send{background:#2563eb;color:#fff;border:none;border-radius:10px;padding:0 14px;height:36px;font-weight:600;cursor:pointer}
    .sc-send:disabled{opacity:.5;cursor:default}
    @media (max-width:520px){.sc-panel{left:8px!important;right:8px!important;width:auto;height:70vh}}
    @media print{.sc-bubble,.sc-panel{display:none!important}}
    `;
    document.head.appendChild(css);

    // ---------- bubble + panel ----------
    const badge = h('span', { class: 'sc-badge' });
    const bubble = h('button', { class: 'sc-bubble', type: 'button', title: 'Team chat (drag to move)', 'aria-label': 'Team chat' });
    bubble.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.7-.8L3 21l1.9-5.1A8.4 8.4 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z"/></svg>';
    bubble.appendChild(badge);
    const panel = h('div', { class: 'sc-panel' });
    document.body.appendChild(bubble);
    document.body.appendChild(panel);

    // remembered position (right/bottom offsets in px)
    let pos = { r: 20, b: 20 };
    try { const s = JSON.parse(localStorage.getItem('staffChatPos') || 'null'); if (s && isFinite(s.r) && isFinite(s.b)) pos = s; } catch (e) { }
    function applyPos() {
        pos.r = Math.min(Math.max(pos.r, 6), Math.max(6, window.innerWidth - 60));
        pos.b = Math.min(Math.max(pos.b, 6), Math.max(6, window.innerHeight - 60));
        bubble.style.right = pos.r + 'px'; bubble.style.bottom = pos.b + 'px';
        const H = Math.min(480, window.innerHeight - 20);
        panel.style.height = H + 'px';
        let bottom = pos.b + 62;
        if (bottom + H > window.innerHeight - 10) bottom = Math.max(10, window.innerHeight - 10 - H);
        panel.style.bottom = bottom + 'px';
        panel.style.right = Math.min(pos.r, Math.max(6, window.innerWidth - 350)) + 'px';
    }
    applyPos();
    window.addEventListener('resize', applyPos);

    let drag = null;
    bubble.addEventListener('pointerdown', e => {
        drag = { x: e.clientX, y: e.clientY, r: pos.r, b: pos.b, moved: false };
        try { bubble.setPointerCapture(e.pointerId); } catch (x) { }
    });
    bubble.addEventListener('pointermove', e => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 6) return;
        drag.moved = true;
        pos.r = drag.r - dx; pos.b = drag.b - dy; applyPos();
    });
    bubble.addEventListener('pointerup', () => {
        if (!drag) return;
        const moved = drag.moved; drag = null;
        if (moved) { try { localStorage.setItem('staffChatPos', JSON.stringify(pos)); } catch (e) { } }
        else toggle();
    });

    function updateBadge() {
        const n = totalUnread();
        badge.style.display = n ? 'block' : 'none';
        badge.textContent = n > 99 ? '99+' : String(n);
    }
    function toggle(force) {
        open = typeof force === 'boolean' ? force : !open;
        panel.classList.toggle('sc-open', open);
        if (open) {
            // unread messages somewhere else? show the list so they are easy to find
            if (current && Object.keys(unread).some(r => r !== current.room && unread[r] > 0)) current = null;
            applyPos(); render(); if (current) markRead(current.room);
        }
    }

    // ---------- data ----------
    function store(msg) {
        const m = cache[msg.room] || (cache[msg.room] = new Map());
        m.set(msg.id, msg);
        if (!lastMsg[msg.room] || lastMsg[msg.room].created_at <= msg.created_at) lastMsg[msg.room] = msg;
    }
    function sorted(room) {
        return Array.from((cache[room] || new Map()).values()).sort((a, b) => a.id - b.id);
    }
    async function refreshSummary() {
        try {
            const [u, recent] = await Promise.all([
                supabaseClient.rpc('chat_unread'),
                supabaseClient.from('chat_messages').select('*').order('id', { ascending: false }).limit(200)
            ]);
            if (!u.error) {
                Object.keys(unread).forEach(k => delete unread[k]);
                (u.data || []).forEach(r => { unread[r.room] = Number(r.unread) || 0; });
                if (open && current) unread[current.room] = 0;
            }
            if (!recent.error) (recent.data || []).forEach(store);
            updateBadge();
            if (open) render();
        } catch (e) { /* retry on the next refresh */ }
    }
    async function loadRoom(room, older) {
        try {
            let q = supabaseClient.from('chat_messages').select('*').eq('room', room).order('id', { ascending: false }).limit(PAGE);
            if (older) {
                const first = sorted(room)[0];
                if (first) q = q.lt('id', first.id);
            }
            const { data, error } = await q;
            if (error) throw error;
            (data || []).forEach(store);
            hasMore[room] = (data || []).length === PAGE;
        } catch (e) { console.warn('Chat: could not load messages', e); }
        if (open && current && current.room === room) renderConversation(older);
    }
    async function markRead(room) {
        unread[room] = 0; updateBadge();
        try {
            await supabaseClient.from('chat_reads').upsert({ user_id: me.id, room: room, last_read_at: new Date().toISOString() }, { onConflict: 'user_id,room' });
        } catch (e) { }
    }
    async function send(text) {
        if (!current) return false;
        const row = { room: current.room, sender_name: me.name, body: text, sender_id: me.id, recipient_id: current.peerId || null };
        try {
            const { data, error } = await supabaseClient.from('chat_messages').insert(row).select().single();
            if (error) throw error;
            store(data);
            markRead(current.room);
            renderConversation();
            return true;
        } catch (e) {
            console.warn('Chat: send failed', e);
            alert('Could not send the message. Please check your connection and try again.');
            return false;
        }
    }

    // ---------- views ----------
    function render() {
        panel.innerHTML = '';
        if (current) { renderConversationShell(); renderConversation(); }
        else renderList();
    }

    function rowFor(opts) {
        const un = unread[opts.room] || 0;
        const lm = lastMsg[opts.room];
        const av = h('div', { class: 'sc-av' + (opts.team ? ' sc-team' : '') }, [opts.team ? 'TC' : initials(opts.name)]);
        if (!opts.team) av.appendChild(h('span', { class: 'sc-dot' + (online.has(opts.peerId) ? ' sc-on' : '') }));
        let preview = opts.team ? 'Everyone in the pharmacy' : (opts.role || '');
        if (lm) preview = (lm.sender_id === me.id ? 'You: ' : (opts.team ? lm.sender_name.split(' ')[0] + ': ' : '')) + lm.body.replace(/\s+/g, ' ');
        return h('div', { class: 'sc-row', onclick: () => openConversation(opts) }, [
            av,
            h('div', { class: 'sc-mid' }, [h('div', { class: 'sc-nm', text: opts.name }), h('div', { class: 'sc-pv', text: preview })]),
            h('div', { class: 'sc-meta' }, [lm ? h('span', { class: 'sc-tm', text: shortTime(lm.created_at) }) : null, un ? h('span', { class: 'sc-un', text: un > 99 ? '99+' : String(un) }) : null])
        ]);
    }

    function renderList() {
        const onlineCount = directory.filter(p => p.user_id !== me.id && online.has(p.user_id)).length;
        const head = h('div', { class: 'sc-head' }, [
            h('div', { class: 'sc-title' }, ['Chat', h('span', { class: 'sc-sub', text: onlineCount ? onlineCount + ' colleague' + (onlineCount > 1 ? 's' : '') + ' online' : 'Nobody else online' })]),
            h('button', { class: 'sc-icon', type: 'button', title: 'Close', onclick: () => toggle(false) }, ['×'])
        ]);
        const list = h('div', { class: 'sc-list' });
        list.appendChild(rowFor({ room: GROUP, name: 'Team chat', team: true }));
        list.appendChild(h('div', { class: 'sc-sec', text: 'Colleagues' }));
        const people = directory.filter(p => p.user_id !== me.id).sort((a, b) => {
            const oa = online.has(a.user_id) ? 0 : 1, ob = online.has(b.user_id) ? 0 : 1;
            return oa - ob || a.name.localeCompare(b.name);
        });
        people.forEach(p => list.appendChild(rowFor({ room: dmRoom(me.id, p.user_id), name: p.name, role: p.role, peerId: p.user_id })));
        if (!people.length) list.appendChild(h('div', { class: 'sc-empty', text: 'No other colleagues found.' }));
        panel.appendChild(head); panel.appendChild(list);
    }

    function openConversation(c) {
        current = { room: c.room, title: c.name, peerId: c.peerId || null, team: !!c.team };
        render();
        loadRoom(c.room);
        markRead(c.room);
    }

    function renderConversationShell() {
        const peerOnline = current.peerId && online.has(current.peerId);
        const head = h('div', { class: 'sc-head' }, [
            h('button', { class: 'sc-icon', type: 'button', title: 'Back', onclick: () => { current = null; render(); } }, ['←']),
            h('div', { class: 'sc-title' }, [current.title, h('span', { class: 'sc-sub', text: current.team ? 'Everyone can read this' : (peerOnline ? 'Online' : 'Offline') })]),
            h('button', { class: 'sc-icon', type: 'button', title: 'Close', onclick: () => toggle(false) }, ['×'])
        ]);
        const msgs = h('div', { class: 'sc-msgs', id: 'scMsgs' });
        const ta = h('textarea', { rows: '1', placeholder: 'Type a message…', maxlength: '2000' });
        const btn = h('button', { class: 'sc-send', type: 'button', text: 'Send' });
        const go = async () => {
            const t = ta.value.trim();
            if (!t) return;
            btn.disabled = true;
            const ok = await send(t);
            btn.disabled = false;
            if (ok) { ta.value = ''; ta.style.height = 'auto'; }
            ta.focus();
        };
        btn.addEventListener('click', go);
        ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
        ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 90) + 'px'; });
        panel.appendChild(head); panel.appendChild(msgs);
        panel.appendChild(h('div', { class: 'sc-form' }, [ta, btn]));
        setTimeout(() => ta.focus(), 30);
    }

    function renderConversation(keepScroll) {
        const box = document.getElementById('scMsgs');
        if (!box || !current) return;
        const prevH = box.scrollHeight, prevTop = box.scrollTop;
        const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        box.innerHTML = '';
        const list = sorted(current.room);
        if (hasMore[current.room]) box.appendChild(h('button', { class: 'sc-more', type: 'button', text: 'Load earlier messages', onclick: () => loadRoom(current.room, true) }));
        if (!list.length) box.appendChild(h('div', { class: 'sc-empty', text: current.team ? 'No messages yet. Say hello to the team.' : 'No messages yet. Say hello to ' + current.title.split(' ')[0] + '.' }));
        let lastDay = '';
        list.forEach(m => {
            const dl = dayLabel(m.created_at);
            if (dl !== lastDay) { box.appendChild(h('div', { class: 'sc-day', text: dl })); lastDay = dl; }
            const mine = m.sender_id === me.id;
            box.appendChild(h('div', { class: 'sc-m' + (mine ? ' sc-mine' : '') }, [
                (!mine && current.team) ? h('span', { class: 'sc-who', text: m.sender_name }) : null,
                m.body,
                h('span', { class: 'sc-t', text: hhmm(m.created_at) })
            ]));
        });
        if (keepScroll) box.scrollTop = prevTop + (box.scrollHeight - prevH);
        else if (nearBottom || !prevH || prevH === box.clientHeight) box.scrollTop = box.scrollHeight;
        else box.scrollTop = prevTop;
    }

    // ---------- live: new messages ----------
    function onNew(msg) {
        if (!msg) return;
        const known = cache[msg.room] && cache[msg.room].has(msg.id);
        store(msg);
        if (msg.sender_id === me.id) { if (open && current && current.room === msg.room) renderConversation(); return; }
        if (known) return;
        const viewing = open && current && current.room === msg.room && document.visibilityState === 'visible';
        if (viewing) { renderConversation(); markRead(msg.room); }
        else {
            unread[msg.room] = (unread[msg.room] || 0) + 1;
            updateBadge();
            beep();
            bubble.classList.remove('sc-ring'); void bubble.offsetWidth; bubble.classList.add('sc-ring');
            if (open && !current) render();
        }
    }
    try {
        supabaseClient.channel('staff_chat_msgs_' + me.id)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, p => onNew(p.new))
            .subscribe();
    } catch (e) { console.warn('Chat realtime failed, falling back to refresh only:', e); }

    // ---------- live: who is online ----------
    try {
        const pres = supabaseClient.channel('staff_chat_presence', { config: { presence: { key: me.id } } });
        pres.on('presence', { event: 'sync' }, () => {
            online.clear();
            Object.keys(pres.presenceState()).forEach(k => online.add(k));
            if (open && (!current || !current.team)) render();
        }).subscribe(status => { if (status === 'SUBSCRIBED') pres.track({ name: me.name, at: Date.now() }); });
    } catch (e) { /* presence is a nicety, the chat works without it */ }

    // first load: if this person has never opened the team chat, start counting from now
    // so old history does not show up as hundreds of unread messages
    try {
        const { data: reads, error } = await supabaseClient.from('chat_reads').select('room').eq('room', GROUP);
        if (!error && !(reads && reads.length)) {
            await supabaseClient.from('chat_reads').upsert({ user_id: me.id, room: GROUP, last_read_at: new Date().toISOString() }, { onConflict: 'user_id,room' });
        }
    } catch (e) { }
    await refreshSummary();
    setInterval(refreshSummary, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshSummary(); });
};
