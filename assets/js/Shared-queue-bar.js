// ============================================
// SHARED QUEUE BAR -- persistent "Call Next Patient" control
// ============================================
// Lives in the app shell (index.html's #queueBarContainer, right under
// the top navbar) which never gets torn down as the SPA navigates
// between modules -- so a cashier can be sitting in Retail POS, or a
// pharmacist on the Dashboard printing labels, and still call the next
// patient / see who they're serving without ever leaving that screen.
//
// app.js calls window.initQueueBar() once, right after login finishes
// resolving. The counter is no longer asked here -- it's chosen at the
// LOGIN SCREEN itself (assets/js/auth.js's showCounterPicker(), right
// after a successful sign-in) and handed off via
// sessionStorage.getItem('staffCounter'). This file just reads that
// value and derives which queue to show from it:
//   'Counter 1' / 'Counter 2' / 'Counter 3'  -> billing stage
//   'Dispensing 1' / 'Dispensing 2' / 'Dispensing 3' -> dispensing stage
//   (the old single 'Dispatch' counter is treated as 'Dispensing 1')
//   nothing stored (skipped at login)         -> no bar at all
//
// Talks to the same `queue_tickets` table + RPC functions
// (call_next_ticket / complete_billing_ticket / complete_dispensing_ticket
// / skip_ticket) as database/queue_module_schema.sql sets up -- nothing
// new needed there.
// ============================================

window.initQueueBar = function initQueueBar() {
    if (window.__queueBarInitialized) return;
    window.__queueBarInitialized = true;

    if (typeof supabaseClient === 'undefined') {
        console.error('❌ supabaseClient is not defined -- queue bar disabled.');
        return;
    }

    const ALL_COUNTER_OPTIONS = ['Counter 1', 'Counter 2', 'Counter 3', 'Dispensing 1', 'Dispensing 2', 'Dispensing 3'];

    function stageForCounter(c) {
        if (c === 'Dispatch' || c === 'Dispensing 1' || c === 'Dispensing 2' || c === 'Dispensing 3') return 'dispensing';
        if (c === 'Counter 1' || c === 'Counter 2' || c === 'Counter 3') return 'billing';
        return null; // unrecognized -- e.g. someone skipped at login
    }

    let counter = sessionStorage.getItem('staffCounter') || null;
    // 🔥 CHANGED: dispensing now has 3 counters (Dispensing 1/2/3). A tab that
    // was signed in before this change may still hold the old 'Dispatch' --
    // treat it as Dispensing 1 so the TV and the queue show the same counter.
    if (counter === 'Dispatch') { counter = 'Dispensing 1'; sessionStorage.setItem('staffCounter', counter); }
    let stage = stageForCounter(counter);

    // Nothing chosen at login (skipped, or an Admin/Manager/Accountant
    // who never sees the picker at all since it's the same picker for
    // everyone) -- no bar to show.
    if (!stage) return;

    let isBilling = stage === 'billing';
    let servingTicket = null;

    // ============================================
    // COUNTER SELECTION -- only reached via the bar's own "Change"
    // button now (not asked automatically -- that happens at login).
    // ============================================
    function askForCounter(onDone) {
        const overlay = document.createElement('div');
        overlay.id = 'counterSelectModal';
        overlay.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.65); backdrop-filter:blur(4px); z-index:2000; display:flex; align-items:center; justify-content:center;';
        overlay.innerHTML = `
            <div style="background:white; border-radius:12px; padding:28px; width:90%; max-width:420px; box-shadow:0 20px 50px rgba(0,0,0,0.4); text-align:center;">
                <i class="fa-solid fa-right-left" style="font-size:2rem; color:#2563eb;"></i>
                <h3 style="margin:12px 0 4px;">Which counter are you working from?</h3>
                <p style="color:#64748b; font-size:0.85rem; margin:0 0 18px;">Used to call patients and show the right counter on their token.</p>
                <div id="counterSelectOptions" style="display:grid; grid-template-columns:1fr 1fr; gap:8px;"></div>
            </div>
        `;
        document.body.appendChild(overlay);

        const optionsWrap = overlay.querySelector('#counterSelectOptions');
        optionsWrap.innerHTML = ALL_COUNTER_OPTIONS.map(opt => `
            <button type="button" class="counter-opt-btn" data-opt="${opt}"
                style="padding:14px 8px; border:1px solid #e2e8f0; border-radius:8px; background:white; color:#0f172a; font-weight:600; cursor:pointer; font-size:0.9rem;">
                ${opt}
            </button>
        `).join('');

        optionsWrap.querySelectorAll('.counter-opt-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                overlay.remove();
                onDone(btn.dataset.opt);
            });
        });
    }

    // ============================================
    // BAR RENDER
    // ============================================
    function renderBar() {
        const barContainer = document.getElementById('queueBarContainer');
        if (!barContainer) return;

        barContainer.innerHTML = `
            <div id="queueBar" style="display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; background:#0f172a; color:#e2e8f0; padding:8px 20px; font-size:0.83rem; border-bottom:1px solid #1e293b;">
                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                    <i class="fa-solid ${isBilling ? 'fa-cash-register' : 'fa-pills'}" style="color:#60a5fa;"></i>
                    <span>${isBilling ? 'Billing' : 'Dispensing'} Queue</span>
                    <span style="color:#334155;">|</span>
                    <span>Counter: <strong id="queueBarCounterLabel" style="color:#fff;"></strong></span>
                    <button id="queueBarChangeCounterBtn" style="background:transparent; border:1px solid #334155; color:#94a3b8; border-radius:5px; padding:2px 8px; font-size:0.72rem; cursor:pointer;">Change</button>
                    <span id="queueBarWaitingBadge" style="background:#1e293b; color:#93c5fd; padding:2px 10px; border-radius:10px; font-size:0.72rem; font-weight:600;">0 waiting</span>
                </div>

                <div id="queueBarIdle" style="display:flex; align-items:center;">
                    <button id="queueBarNextBtn" style="background:#2563eb; color:white; border:none; border-radius:6px; padding:7px 16px; font-weight:600; font-size:0.82rem; cursor:pointer; display:flex; align-items:center; gap:6px;">
                        <i class="fa-solid fa-forward"></i> Call Next Patient
                    </button>
                </div>

                <div id="queueBarServing" style="display:none; align-items:center; gap:10px; flex-wrap:wrap;">
                    <span>Serving <strong id="queueBarServingToken" style="color:#fbbf24;">#--</strong> -- <span id="queueBarServingName" style="color:#fff;"></span></span>
                    <span id="queueBarBillingActions" style="${isBilling ? 'display:flex;' : 'display:none;'} gap:8px;">
                        <button id="queueBarOpenPosBtn" style="background:#2563eb; color:white; border:none; border-radius:6px; padding:6px 12px; font-size:0.78rem; cursor:pointer;"><i class="fa-solid fa-cart-shopping"></i> Open in POS</button>
                        <button id="queueBarCompleteBillingBtn" style="background:#059669; color:white; border:none; border-radius:6px; padding:6px 12px; font-size:0.78rem; cursor:pointer;"><i class="fa-solid fa-check"></i> Send to Dispensing</button>
                    </span>
                    <span id="queueBarDispensingActions" style="${!isBilling ? 'display:flex;' : 'display:none;'} gap:8px;">
                        <button id="queueBarCompleteDispensingBtn" style="background:#059669; color:white; border:none; border-radius:6px; padding:6px 12px; font-size:0.78rem; cursor:pointer;"><i class="fa-solid fa-check"></i> Mark Complete</button>
                    </span>
                    <button id="queueBarSkipBtn" style="background:transparent; border:1px solid #334155; color:#cbd5e1; border-radius:6px; padding:6px 12px; font-size:0.78rem; cursor:pointer;"><i class="fa-solid fa-clock"></i> Send to Pending (No Show)</button>
                </div>
            </div>
        `;

        document.getElementById('queueBarCounterLabel').textContent = counter;
        document.getElementById('queueBarChangeCounterBtn').addEventListener('click', () => {
            askForCounter(newCounter => {
                const newStage = stageForCounter(newCounter);
                counter = newCounter === 'Dispatch' ? 'Dispensing 1' : newCounter;
                sessionStorage.setItem('staffCounter', counter);

                if (newStage !== stage) {
                    // Switched from billing to dispensing (or vice versa) --
                    // e.g. the pharmacist covering a billing counter for a
                    // bit. Whatever was being served under the old stage
                    // stays saved under its own key (queueServingTicket_billing
                    // / _dispensing) so it's still there if they switch back;
                    // this station starts idle under the new stage.
                    stage = newStage;
                    isBilling = stage === 'billing';
                    try {
                        const saved = sessionStorage.getItem(servingStorageKey());
                        servingTicket = saved ? JSON.parse(saved) : null;
                    } catch (e) { servingTicket = null; }
                    renderBar();
                    loadWaitingCount();
                } else {
                    document.getElementById('queueBarCounterLabel').textContent = counter;
                }
            });
        });
        document.getElementById('queueBarNextBtn').addEventListener('click', callNext);
        document.getElementById('queueBarSkipBtn').addEventListener('click', skipCurrent);
        if (isBilling) {
            document.getElementById('queueBarOpenPosBtn').addEventListener('click', openInPos);
            document.getElementById('queueBarCompleteBillingBtn').addEventListener('click', completeBilling);
        } else {
            document.getElementById('queueBarCompleteDispensingBtn').addEventListener('click', completeDispensing);
        }

        renderServingState();
    }

    function renderServingState() {
        const idleEl = document.getElementById('queueBarIdle');
        const servingEl = document.getElementById('queueBarServing');
        if (!idleEl || !servingEl) return;

        if (servingTicket) {
            idleEl.style.display = 'none';
            servingEl.style.display = 'flex';
            document.getElementById('queueBarServingToken').textContent = '#' + servingTicket.token_number;
            document.getElementById('queueBarServingName').textContent = servingTicket.patient_name;
        } else {
            idleEl.style.display = 'flex';
            servingEl.style.display = 'none';
        }
    }

    function servingStorageKey() {
        return 'queueServingTicket_' + stage;
    }

    function setServing(ticket) {
        servingTicket = ticket;
        if (ticket) sessionStorage.setItem(servingStorageKey(), JSON.stringify(ticket));
        else sessionStorage.removeItem(servingStorageKey());
        renderServingState();
        // 🔥 ADDED: let any other queue UI on this same page (e.g. the
        // Dashboard's own "Dispensing Queue" card, shown only for
        // Dispensing logins) know the serving ticket changed, so both stay
        // in sync immediately without a page reload.
        window.dispatchEvent(new CustomEvent('queueServingChanged', { detail: { stage, ticket } }));
    }

    // 🔥 ADDED: pick up serving-ticket changes made by OTHER queue UI on
    // this same page (e.g. the Dashboard's dispatch card) without
    // re-writing storage ourselves -- avoids an event ping-pong. This bar
    // only ever mounts once for the whole session (see
    // window.__queueBarInitialized above), so a plain addEventListener
    // here is safe and never stacks up duplicate listeners.
    window.addEventListener('queueServingChanged', (e) => {
        if (!e.detail || e.detail.stage !== stage) return;
        servingTicket = e.detail.ticket;
        renderServingState();
    });

    // ============================================
    // ACTIONS
    // ============================================
    async function callNext() {
        const btn = document.getElementById('queueBarNextBtn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Calling...'; }
        try {
            const { data, error } = await supabaseClient.rpc('call_next_ticket', { p_stage: stage, p_counter: counter });
            if (error) throw error;
            // 🔥 FIX: call_next_ticket() RETURNS a single queue_tickets row
            // (not SETOF) -- when nobody is waiting, Postgres still hands
            // back ONE row with every column null instead of "no rows",
            // and that object is truthy in JS. The old `if (!data)` check
            // never caught that case, so this bar ended up showing
            // "Serving #null -- null" the moment the queue actually ran
            // dry (exactly what was reported: attending the last patient
            // shows "null" instead of going back to idle). .id is null
            // only on that empty row, never on a real ticket, so checking
            // it tells the two cases apart.
            if (!data || !data.id) {
                alert(`No patients waiting for ${isBilling ? 'billing' : 'dispensing'} right now.`);
            } else {
                setServing(data);
            }
            loadWaitingCount();
        } catch (err) {
            console.error('Error calling next ticket:', err);
            alert('Error calling next patient: ' + (err.message || err));
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-forward"></i> Call Next Patient'; }
        }
    }

    function openInPos() {
        if (!servingTicket) return;
        sessionStorage.setItem('activeQueueTicket', JSON.stringify({
            id: servingTicket.id,
            tokenNumber: servingTicket.token_number,
            patientName: servingTicket.patient_name,
            customerId: servingTicket.customer_id,
            customerType: servingTicket.customer_type,
            phone: servingTicket.phone,
            nhimaNumber: servingTicket.nhima_number
        }));

        document.querySelectorAll('.top-link').forEach(l => l.classList.remove('active'));
        const transactionLink = document.querySelector('.top-link[data-module="transaction"]');
        if (transactionLink) transactionLink.classList.add('active');

        if (typeof loadSubModule === 'function') {
            loadSubModule('transaction', 'retail');
        } else {
            alert('Could not open POS automatically -- go to Transaction > Retail.');
        }
    }

    async function completeBilling() {
        if (!servingTicket) return;
        try {
            const { error } = await supabaseClient.rpc('complete_billing_ticket', { p_ticket_id: servingTicket.id });
            if (error) throw error;
            setServing(null);
            loadWaitingCount();
        } catch (err) {
            console.error('Error completing billing:', err);
            alert('Error: ' + (err.message || err));
        }
    }

    async function completeDispensing() {
        if (!servingTicket) return;
        try {
            const { error } = await supabaseClient.rpc('complete_dispensing_ticket', { p_ticket_id: servingTicket.id });
            if (error) throw error;
            setServing(null);
            loadWaitingCount();
        } catch (err) {
            console.error('Error completing dispensing:', err);
            alert('Error: ' + (err.message || err));
        }
    }

    // 🔥 CHANGED: this used to call skip_ticket(), which marked the
    // ticket 'skipped' -- a dead end nothing in the app could ever
    // recall. Patients who simply weren't in the waiting area yet when
    // called need a way back in, so this now sends them to
    // send_ticket_to_pending() instead: it frees this counter's serving
    // slot exactly the same way, but the ticket lands in the "Pending
    // (No-Show)" list on the CRM registration screen, where staff can
    // recall it back into the correct waiting line whenever the patient
    // turns up. Immediately calling next() afterwards is the "trigger
    // next client" behavior that was asked for -- staff don't have to
    // click "Call Next" a second time after sending someone to pending.
    async function skipCurrent() {
        if (!servingTicket) return;
        if (!confirm(`Send token #${servingTicket.token_number} (${servingTicket.patient_name}) to Pending? They'll be off this counter and can be recalled later from the CRM screen's Pending list.`)) return;
        try {
            const { error } = await supabaseClient.rpc('send_ticket_to_pending', { p_ticket_id: servingTicket.id });
            if (error) throw error;
            setServing(null);
            loadWaitingCount();
            await callNext();
        } catch (err) {
            console.error('Error sending ticket to pending:', err);
            alert('Error: ' + (err.message || err));
        }
    }

    // ============================================
    // WAITING COUNT (small badge -- live + polling fallback)
    // ============================================
    async function loadWaitingCount() {
        const badge = document.getElementById('queueBarWaitingBadge');
        if (!badge) return;
        const today = new Date().toISOString().split('T')[0];
        const { count, error } = await supabaseClient
            .from('queue_tickets')
            .select('id', { count: 'exact', head: true })
            .eq('queue_date', today)
            .eq('status', 'waiting_' + stage);

        if (error) { console.warn('Error loading waiting count:', error); return; }
        badge.textContent = `${count || 0} waiting`;
        // 🔥 ADDED: this bar's realtime channel + 8s poll are the only
        // live source of the waiting count on the page -- broadcast it so
        // the Dashboard's dispatch card (which has no polling/channel of
        // its own, to avoid stacking one up on every Dashboard revisit)
        // can keep its own badge current too.
        window.dispatchEvent(new CustomEvent('queueWaitingCountChanged', { detail: { stage, count: count || 0 } }));
    }

    try {
        supabaseClient
            .channel('queue_bar_' + stage + '_' + Date.now())
            .on('postgres_changes', { event: '*', schema: 'public', table: 'queue_tickets' }, () => loadWaitingCount())
            .subscribe();
    } catch (e) {
        console.warn('Queue bar: realtime subscription failed, polling only:', e);
    }
    setInterval(loadWaitingCount, 8000);

    // ============================================
    // INIT -- counter already known (chosen at login), just show the bar
    // ============================================
    try {
        const saved = sessionStorage.getItem(servingStorageKey());
        if (saved) servingTicket = JSON.parse(saved);
    } catch (e) { /* ignore */ }

    renderBar();
    loadWaitingCount();

    // 🔥 ADDED: re-sync against the database on load, instead of trusting
    // sessionStorage alone. sessionStorage is per-tab -- it's gone the
    // moment a tab is closed and reopened, the browser/device is swapped,
    // or the app is reloaded after a crash. Whenever that happened, this
    // bar used to come back up showing "idle" (Call Next Patient) even
    // though the database still had this exact counter actively serving
    // whoever was last called -- and clicking Call Next in that state
    // grabbed a brand-new patient on top of the old one, orphaning it
    // forever (nothing left to ever mark it complete). The database
    // function itself now refuses to do that (see call_next_ticket's
    // guard), but fixing it here too means staff don't even see a
    // misleading "idle" button in the first place after a refresh --
    // the bar just quietly shows who they're really still serving.
    //
    // 🔥 CHANGED: this used to run ONCE, right after login. That left a
    // real gap: queue_tickets resets its numbering every day (queries
    // elsewhere filter on queue_date = today), but if a terminal is just
    // left logged in overnight (never closed/reloaded -- common on a
    // pharmacy counter machine), this bar and the Dashboard's "Now
    // Serving" card kept showing YESTERDAY's last patient name and token
    // number indefinitely the next morning, since nothing ever re-checked
    // after that first load. Turning this into a function that also
    // re-runs on an interval means the moment the date rolls over (this
    // function always computes "today" fresh), today's query stops
    // matching yesterday's ticket, comes back empty, and the stale label
    // gets cleared automatically -- same as it already does today when
    // another device completes/skips the ticket out from under this one.
    async function resyncServingFromDb() {
        try {
            const today = new Date().toISOString().split('T')[0];
            const counterField = isBilling ? 'billing_counter' : 'dispensing_counter';
            const servingStatus = isBilling ? 'serving_billing' : 'serving_dispensing';

            const { data, error } = await supabaseClient
                .from('queue_tickets')
                .select('*')
                .eq('queue_date', today)
                .eq('status', servingStatus)
                // tickets called before the rename may still say 'Dispatch' (= Dispensing 1)
                .in(counterField, counter === 'Dispensing 1' ? ['Dispensing 1', 'Dispatch'] : [counter])
                .order(isBilling ? 'called_billing_at' : 'called_dispensing_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) { console.warn('Queue bar: could not re-sync serving ticket from DB:', error); return; }

            if (data) {
                // DB says this counter is actively serving someone --
                // trust that over whatever sessionStorage had (or didn't).
                if (!servingTicket || servingTicket.id !== data.id) {
                    setServing(data);
                }
            } else if (servingTicket) {
                // sessionStorage thought we were serving someone, but the
                // database disagrees -- either completed/sent to pending
                // from another tab/device, or (most commonly) it's simply
                // a new day now and that ticket belongs to yesterday.
                // Clear the stale local state either way.
                setServing(null);
            }
        } catch (e) {
            console.warn('Queue bar: resync from DB failed (non-fatal):', e);
        }
    }

    resyncServingFromDb();
    setInterval(resyncServingFromDb, 60000);

    // ============================================
    // 🔥 ADDED: "THIS COUNTER IS OPEN" HEARTBEAT (for the waiting-room TVs)
    // ============================================
    // The TV display shows only the counters that are open. A counter counts
    // as open while a staff member is signed in at it, so every 30 seconds this
    // page refreshes one row in queue_counter_presence (one row per counter).
    // The TV treats a row older than 90 seconds as closed, so a counter closes
    // by itself shortly after the staff member signs out or closes the tab.
    // If the table is missing or the call fails, nothing else is affected.
    let lastBeatCounter = null;
    async function counterHeartbeat() {
        try {
            const st = stageForCounter(counter);
            if (!counter || !st) return;
            if (lastBeatCounter && lastBeatCounter !== counter) {
                // moved to another counter: free the old one straight away
                await supabaseClient.from('queue_counter_presence').delete().eq('counter', lastBeatCounter);
                lastBeatCounter = null;
            }
            const { error } = await supabaseClient
                .from('queue_counter_presence')
                .upsert({ counter: counter, stage: st, last_seen: new Date().toISOString() }, { onConflict: 'counter' });
            if (!error) lastBeatCounter = counter;
        } catch (e) {
            // non-fatal: the TV just falls back to the counters that are serving someone
        }
    }
    counterHeartbeat();
    setInterval(counterHeartbeat, 30000);
};