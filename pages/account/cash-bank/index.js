// ============================================
// CASH & BANK MANAGEMENT MODULE (TRANSFER ONLY)
// ============================================

// Global references so HTML buttons work
// 🔥 FIX: this is an SPA -- navigating away and back to this page
// re-executes this whole script. 'let' at top-level scope collides with
// itself on re-execution ("Identifier 'state' has already been
// declared"), a SyntaxError that aborts the ENTIRE script before
// anything -- including window.openOpeningBalanceModal -- ever gets
// defined. 'var' can be safely redeclared; the typeof guard on
// exchangeRate additionally avoids resetting it back to defaults on a
// re-run (state gets fully reassigned inside the IIFE regardless, so it
// doesn't need the same guard).
if (typeof state === 'undefined') { var state = {}; }
if (typeof exchangeRate === 'undefined') { var exchangeRate = { zmwPerUsd: 25.00 }; }

(async function initCashPage() {
    console.log("💰 Cash & Bank Management initializing...");

    if (typeof supabaseClient === 'undefined') {
        console.error("❌ supabaseClient is not defined.");
        return;
    }

    // ============================================
    // GLOBAL STATE
    // ============================================
    state = {
        // 🔥 FIX: consolidated to a single stored rate (ZMW per USD).
        // Previously usdToZmw and zmwToUsd were entered and stored
        // separately -- nothing forced them to actually be each other's
        // inverse, so they could drift apart. zmwToUsd is now always
        // computed from zmwPerUsd, never entered independently.
        exchangeRate: {
            zmwPerUsd: 25.00
        },
        glJournalLines: [],
        glAccounts: {} // Stores the real COA codes from your DB
    };

    // ============================================
    // LOAD CHART OF ACCOUNTS FOR GL MAPPING (FIXED)
    // ============================================

    async function loadGLAccounts() {
        try {
            const { data, error } = await supabaseClient
                .from('chart_of_accounts')
                .select('code, name')
                .in('code', ['1111', '1120', '1121']);

            if (error) throw error;

            const mapping = {};
            (data || []).forEach(acc => {
                mapping[acc.code] = acc.name;
            });

            state.glAccounts = {
                '1111': mapping['1111'] || 'Cash in Hand (ZMW)',
                '1120': mapping['1120'] || 'Bank - USD',
                '1121': mapping['1121'] || 'Bank - ZMW'
            };
            
            console.log("✅ GL Account Mapping loaded:", state.glAccounts);
        } catch (error) {
            console.error('Error loading GL accounts:', error);
            state.glAccounts = {
                '1111': 'Cash in Hand (ZMW)',
                '1120': 'Bank - USD',
                '1121': 'Bank - ZMW'
            };
        }
    }

    // ============================================
    // ACCOUNT CONFIGURATION
    // ============================================
    const ACCOUNT_CURRENCY_MAP = {
        '1111': { currency: 'ZMW', symbol: 'ZK' },
        '1120': { currency: 'USD', symbol: '$' },
        '1121': { currency: 'ZMW', symbol: 'ZK' }
    };

    function getCurrencySymbol(accountCode) {
        return ACCOUNT_CURRENCY_MAP[accountCode]?.symbol || 'ZK';
    }

    function getCurrency(accountCode) {
        return ACCOUNT_CURRENCY_MAP[accountCode]?.currency || 'ZMW';
    }

    // ============================================
    // LOAD DATA FROM GL
    // ============================================

    async function loadGLJournalLines() {
        try {
            const codes = ['1111', '1120', '1121'];

            // 🔥 FIX: this was a single unpaginated fetch -- the same
            // Supabase/PostgREST 1000-row cap bug found (and fixed) in
            // Chart of Accounts, Trial Balance, Financial Statements, and
            // General Ledger. Only ~77 journal_lines touch these 3
            // cash/bank accounts today, so it isn't cutting anything off
            // yet, but that's exactly how the Accounts Receivable bug
            // stayed invisible until the ledger grew past 1000 rows --
            // paginating now means this page's cash/bank balances stay
            // correct as transaction volume grows, instead of silently
            // breaking again later.
            const PAGE_SIZE = 1000;
            let allLines = [];
            let offset = 0;

            while (true) {
                const { data, error } = await supabaseClient
                    .from('journal_lines')
                    .select(`
                        id,
                        account_code,
                        debit,
                        credit,
                        description,
                        journal_entries!inner (
                            entry_date,
                            journal_number,
                            status
                        )
                    `)
                    .in('account_code', codes)
                    .eq('journal_entries.status', 'Posted')
                    .order('entry_date', { ascending: false, foreignTable: 'journal_entries' })
                    .range(offset, offset + PAGE_SIZE - 1);

                if (error) throw error;

                allLines = allLines.concat(data || []);

                if (!data || data.length < PAGE_SIZE) break;
                offset += PAGE_SIZE;
            }

            state.glJournalLines = allLines;

            const foundCodes = [...new Set(allLines.map(l => l.account_code))];
            console.log(`✅ Loaded ${state.glJournalLines.length} GL lines for Cash/Bank.`);
            console.log(`   Found balances in these GL Codes: ${foundCodes.join(', ')}`);

        } catch (error) {
            console.error('Error loading GL journal lines:', error);
            state.glJournalLines = [];
        }
    }

    async function loadExchangeRate() {
        try {
            const { data, error } = await supabaseClient
                .from('exchange_rates')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (!error && data) {
                // usd_to_zmw IS the ZMW-per-USD rate -- same number, just
                // read from the existing column name for compatibility.
                state.exchangeRate.zmwPerUsd = parseFloat(data.usd_to_zmw) || 25.00;
                updateExchangeRateDisplay();
            }
        } catch (error) {
            console.log('Using default exchange rates');
        }
    }

    // ============================================
    // RENDER FUNCTIONS
    // ============================================

    function renderBalances() {
        const balances = { '1111': 0, '1120': 0, '1121': 0 };
        const counts = { '1111': 0, '1120': 0, '1121': 0 };

        state.glJournalLines.forEach(line => {
            if (balances[line.account_code] !== undefined) {
                balances[line.account_code] += (line.debit || 0) - (line.credit || 0);
                counts[line.account_code]++;
            }
        });

        document.getElementById('cashBalance').textContent = `ZK ${formatNumber(balances['1111'])}`;
        // 🔥 ADDED: shows the ZMW-equivalent alongside the raw USD
        // balance, for reference -- the actual balance stays in USD
        // (that's what's really in the account), this is just a
        // conversion at today's rate, not a stored or calculated value.
        const usdZmwEquivalent = balances['1120'] * state.exchangeRate.zmwPerUsd;
        document.getElementById('usdBalance').textContent = `$ ${formatNumber(balances['1120'])} (ZK ${formatNumber(usdZmwEquivalent)})`;
        document.getElementById('zmwBalance').textContent = `ZK ${formatNumber(balances['1121'])}`;

        document.getElementById('cashCount').textContent = `${counts['1111']} GL tx`;
        document.getElementById('usdCount').textContent = `${counts['1120']} GL tx`;
        document.getElementById('zmwCount').textContent = `${counts['1121']} GL tx`;

        // 🔥 ADDED: clicking a stat card shows that account's full
        // statement -- reuses the existing account filter + transaction
        // table rather than building a separate statement view, since
        // that filter already does exactly this.
        wireStatCardClick('cashBalance', '1111');
        wireStatCardClick('usdBalance', '1120');
        wireStatCardClick('zmwBalance', '1121');
    }

    function wireStatCardClick(elementId, accountCode) {
        const el = document.getElementById(elementId);
        if (!el) return;
        const card = el.closest('.balance-card') || el;
        if (card.dataset.clickWired) return; // avoid stacking listeners on re-render
        card.dataset.clickWired = 'true';
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
            const filterEl = document.getElementById('accountFilter');
            if (filterEl) {
                filterEl.value = accountCode;
                renderTransactions();
            }
            const table = document.getElementById('transactionTableBody');
            if (table) table.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
    }

    function updateExchangeRateDisplay() {
        const rate = state.exchangeRate.zmwPerUsd;
        document.getElementById('usdToZmwRate').textContent = rate.toFixed(4);
        document.getElementById('zmwToUsdRate').textContent = (1 / rate).toFixed(4);
    }

    function renderTransactions() {
        const tbody = document.getElementById('transactionTableBody');
        const countSpan = document.getElementById('transactionListCount');
        const countMain = document.getElementById('transactionCount');

        if (!tbody) return;

        const accountFilter = document.getElementById('accountFilter')?.value || 'all';
        const startDate = document.getElementById('startDate')?.value;
        const endDate = document.getElementById('endDate')?.value;

        let filtered = state.glJournalLines;

        if (accountFilter !== 'all') {
            filtered = filtered.filter(line => line.account_code === accountFilter);
        }
        if (startDate) {
            filtered = filtered.filter(line => line.journal_entries?.entry_date >= startDate);
        }
        if (endDate) {
            filtered = filtered.filter(line => line.journal_entries?.entry_date <= endDate);
        }

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 40px; color: #94a3b8;">
                <i class="fa-regular fa-circle-check" style="font-size: 2rem; display: block; margin-bottom: 10px;"></i>
                No transactions found in the General Ledger for these accounts.
            </td></tr>`;
            if (countSpan) countSpan.textContent = '0 transactions';
            if (countMain) countMain.textContent = '0 transactions';
            return;
        }

        let runningBalance = 0;

        tbody.innerHTML = filtered.map(line => {
            const amount = (line.debit || 0) - (line.credit || 0);
            runningBalance += amount;

            const date = line.journal_entries?.entry_date ? new Date(line.journal_entries.entry_date).toLocaleDateString() : 'N/A';
            const journalNo = line.journal_entries?.journal_number || '-';
            const accountName = state.glAccounts[line.account_code] || line.account_code;

            return `
            <tr>
                <td style="padding-left: 20px;">${date}</td>
                <td><strong>${line.account_code}</strong><br><span style="font-size: 0.7rem; color: #94a3b8;">${accountName}</span></td>
                <td>${line.description || '-'}</td>
                <td>${journalNo}</td>
                <td style="text-align: right; color: #dc2626;">${line.debit > 0 ? formatNumber(line.debit) : '-'}</td>
                <td style="text-align: right; color: #22c55e;">${line.credit > 0 ? formatNumber(line.credit) : '-'}</td>
                <td style="text-align: right; font-weight: 600; color: ${runningBalance >= 0 ? '#2563eb' : '#dc2626'};">
                    ${formatNumber(runningBalance)}
                </td>
            </tr>
            `;
        }).join('');

        if (countSpan) countSpan.textContent = `${filtered.length} transactions`;
        if (countMain) countMain.textContent = `${filtered.length} transactions`;
    }

    // ============================================
    // EXPOSED FUNCTIONS (FOR HTML BUTTONS)
    // ============================================

    window.openNewTransfer = function() {
        const modal = document.getElementById('transferModal');
        const form = document.getElementById('transferForm');

        form.reset();
        document.getElementById('editTransferId').value = '';
        document.getElementById('txDate').value = new Date().toISOString().split('T')[0];
        document.getElementById('txExchangeRate').value = state.exchangeRate.zmwPerUsd;
        
        document.getElementById('exchangeRateGroup').style.display = 'none';
        document.getElementById('convertedAmountDisplay').style.display = 'none';
        
        modal.classList.add('show');
    };

    // 🔥 ADDED: the account that absorbs the nominal difference on a
    // cross-currency transfer. Confirmed against real posted data that
    // recording K5000 on one side and $250 on the other (same
    // transaction, same rate, genuinely equal in value) leaves every
    // cross-currency transfer's own journal entry mathematically
    // unbalanced -- debits never equal credits within that single
    // entry, which is what actually broke the trial balance. This
    // account is not a real gain or loss (nothing was actually gained
    // or lost -- it's the same value, just expressed in two different
    // currencies), so it's classified as Equity, not Revenue/Expense.
    async function ensureTranslationAccount() {
        const { data: existing } = await supabaseClient
            .from('chart_of_accounts')
            .select('code')
            .eq('code', '3900')
            .maybeSingle();

        if (!existing) {
            await supabaseClient.from('chart_of_accounts').insert([{
                code: '3900',
                name: 'Currency Translation Reserve',
                type: 'Equity',
                category: 'Equity',
                normal_balance: 'Credit',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            }]);
        }
    }

    window.saveTransfer = async function() {
        const fromAccount = document.getElementById('fromAccount').value;
        const toAccount = document.getElementById('toAccount').value;
        const amount = parseFloat(document.getElementById('txAmount').value);
        const description = document.getElementById('txDescription').value.trim();
        const reference = document.getElementById('txReference').value.trim();
        const date = document.getElementById('txDate').value;
        const exchangeRate = parseFloat(document.getElementById('txExchangeRate').value);

        if (!fromAccount || !toAccount || fromAccount === toAccount) {
            showToast('Please select valid, different accounts for transfer', 'error'); return;
        }
        if (!amount || amount <= 0 || !description || !date) {
            showToast('Please fill in all required fields', 'error'); return;
        }

        const fromCurrency = getCurrency(fromAccount);
        const toCurrency = getCurrency(toAccount);
        if (fromCurrency !== toCurrency && (!exchangeRate || exchangeRate <= 0)) {
            showToast('Please enter a valid exchange rate for cross-currency transfer', 'error'); return;
        }

        try {
            const journalNumber = `TRANS-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;

            const journal = {
                entry_date: date,
                reference: reference || journalNumber,
                description: `Internal Transfer: ${description}`,
                journal_number: journalNumber,
                status: 'Posted',
                created_at: new Date().toISOString()
            };

            const { data: journalData, error: jError } = await supabaseClient
                .from('journal_entries')
                .insert([journal])
                .select();

            if (jError) throw jError;

            let amountToDebit = amount;
            if (fromCurrency !== toCurrency && exchangeRate > 0) {
                // 🔥 FIX: this used to always multiply by the entered
                // rate regardless of direction. The rate is always
                // entered as "ZMW per USD" -- converting ZMW into USD
                // means dividing by that rate, converting USD into ZMW
                // means multiplying by it. Applying the same multiply in
                // both directions silently produced the wrong destination
                // amount whenever the transfer went ZMW -> USD.
                amountToDebit = fromCurrency === 'USD'
                    ? amount * exchangeRate   // USD -> ZMW
                    : amount / exchangeRate;  // ZMW -> USD
            }

            const lines = [
                { journal_entry_id: journalData[0].id, account_code: fromAccount, debit: 0, credit: amount, description: `Transfer Out: ${description}` },
                { journal_entry_id: journalData[0].id, account_code: toAccount, debit: amountToDebit, credit: 0, description: `Transfer In: ${description}` }
            ];

            // 🔥 ADDED: for a cross-currency transfer, the two lines
            // above use different currencies' raw numbers (e.g. 5000
            // ZMW vs 250 USD) -- genuinely equal in value, but never
            // equal as numbers, so the entry is unbalanced without a
            // third line. Confirmed this is exactly what broke the
            // trial balance for every existing cross-currency transfer.
            if (fromCurrency !== toCurrency) {
                await ensureTranslationAccount();
                const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
                const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
                const diff = totalDebit - totalCredit;

                if (Math.abs(diff) > 0.01) {
                    lines.push({
                        journal_entry_id: journalData[0].id,
                        account_code: '3900',
                        debit: diff < 0 ? Math.abs(diff) : 0,
                        credit: diff > 0 ? diff : 0,
                        description: `Currency translation: ${description}`
                    });
                }
            }

            const { error: lineError } = await supabaseClient.from('journal_lines').insert(lines);
            if (lineError) throw lineError;

            showToast('Internal transfer posted successfully!', 'success');
            closeModal('transferModal');
            await refreshCashData();

        } catch (error) {
            console.error('Error saving transfer:', error);
            showToast('Error saving transfer: ' + error.message, 'error');
        }
    };

    window.applyFilters = function() {
        renderTransactions();
    };

    window.editExchangeRate = function() {
        document.getElementById('editZmwPerUsd').value = state.exchangeRate.zmwPerUsd;
        document.getElementById('exchangeRateModal').classList.add('show');
    };

    // ============================================
    // 🔥 ADDED: OPENING BALANCE
    // ============================================
    // Debit the account, Credit Opening Balance Equity (3000), same
    // pattern already used for suppliers elsewhere in this system.
    //
    // 🔥 FIX: this used to be a plain "run it once" modal with only a
    // warning ("running it again adds another opening entry on top") --
    // nothing actually stopped a second run from silently stacking a
    // second opening entry on an account that already had one, which is
    // exactly how a mistyped opening balance got compounded instead of
    // corrected. Each account is now locked once it has an opening entry:
    // its field shows the amount already on record and an explicit
    // "Adjust" action posts a separate correcting journal entry for the
    // difference, instead of re-running the same "opening balance" insert
    // on top of itself.

    // Sums this account's existing "Opening balance" journal line(s) --
    // normally just one, but summed defensively in case an old duplicate
    // is already sitting there from before this lock existed.
    function getExistingOpeningBalance(code) {
        return state.glJournalLines
            .filter(l => l.account_code === code && l.description === 'Opening balance')
            .reduce((sum, l) => sum + (parseFloat(l.debit) || 0) - (parseFloat(l.credit) || 0), 0);
    }

    function buildOpeningBalanceRow(code, label) {
        const existing = getExistingOpeningBalance(code);
        if (existing > 0.009) {
            // Locked -- already has an opening entry.
            return `
                <div style="margin-bottom:12px;">
                    <label style="display:block;font-weight:500;color:#475569;margin-bottom:4px;font-size:0.85rem;">${label}</label>
                    <div style="display:flex;align-items:center;gap:8px;">
                        <div style="flex:1;padding:8px 10px;border:1px solid #e2e8f0;border-radius:6px;background:#f8fafc;color:#0f172a;font-weight:600;">
                            ${code === '1120' ? '$' : 'ZK'} ${formatNumber(existing)}
                        </div>
                        <button type="button" onclick="toggleOpeningBalanceAdjust('${code}')" style="background:white;border:1px solid #cbd5e1;color:#475569;padding:8px 12px;border-radius:6px;cursor:pointer;font-size:0.8rem;white-space:nowrap;">
                            <i class="fa-solid fa-pen"></i> Adjust
                        </button>
                    </div>
                    <small style="color:#94a3b8;">Opening balance already set for this account.</small>
                    <div id="obAdjustRow_${code}" style="display:none;margin-top:8px;">
                        <label style="display:block;font-weight:500;color:#b45309;margin-bottom:4px;font-size:0.8rem;">Correct opening balance to:</label>
                        <input type="number" id="obAdjust${code}" step="0.01" min="0" value="${existing.toFixed(2)}" style="width:100%;padding:8px 10px;border:1px solid #f59e0b;border-radius:6px;">
                        <small style="color:#64748b;">Saving posts a separate adjustment entry for the difference -- the original opening entry is left as a record, not edited or deleted.</small>
                    </div>
                </div>
            `;
        }
        // Not set yet -- normal editable field.
        return `
            <div style="margin-bottom:12px;">
                <label style="display:block;font-weight:500;color:#475569;margin-bottom:4px;font-size:0.85rem;">${label}</label>
                <input type="number" id="ob${code}" step="0.01" min="0" placeholder="0.00" style="width:100%;padding:8px 10px;border:1px solid #e2e8f0;border-radius:6px;">
            </div>
        `;
    }

    window.toggleOpeningBalanceAdjust = function(code) {
        const row = document.getElementById(`obAdjustRow_${code}`);
        if (row) row.style.display = row.style.display === 'none' ? 'block' : 'none';
    };

    window.openOpeningBalanceModal = function() {
        // Always rebuilt fresh so the lock state (which accounts already
        // have an opening entry) is current every time this is opened.
        const existingModal = document.getElementById('openingBalanceModal');
        if (existingModal) existingModal.remove();

        const html = `
        <div id="openingBalanceModal" class="modal">
            <div class="modal-dialog" style="max-width:440px;">
                <div style="background:white;padding:25px;border-radius:10px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
                        <h4 style="margin:0;"><i class="fa-solid fa-coins" style="color:#f59e0b;"></i> Set Opening Balance</h4>
                        <button onclick="closeModal('openingBalanceModal')" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:#94a3b8;">&times;</button>
                    </div>
                    <p style="color:#64748b;font-size:0.85rem;margin-bottom:16px;">Leave a blank field's account for later. An account that already has an opening balance is locked here -- use its Adjust button to correct it.</p>
                    ${buildOpeningBalanceRow('1111', 'Cash in Hand (ZMW)')}
                    ${buildOpeningBalanceRow('1120', 'Bank (USD)')}
                    ${buildOpeningBalanceRow('1121', 'Bank (ZMW)')}
                    <div style="margin-bottom:16px;">
                        <label style="display:block;font-weight:500;color:#475569;margin-bottom:4px;font-size:0.85rem;">Date</label>
                        <input type="date" id="obDate" style="width:100%;padding:8px 10px;border:1px solid #e2e8f0;border-radius:6px;">
                    </div>
                    <div style="display:flex;gap:10px;justify-content:flex-end;">
                        <button onclick="closeModal('openingBalanceModal')" style="background:white;border:1px solid #e2e8f0;padding:8px 20px;border-radius:6px;cursor:pointer;">Cancel</button>
                        <button id="saveOpeningBalanceBtn" onclick="saveOpeningBalance()" style="background:#2563eb;color:white;border:none;padding:8px 20px;border-radius:6px;cursor:pointer;">
                            <i class="fa-solid fa-floppy-disk"></i> Save
                        </button>
                    </div>
                </div>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', html);
        document.getElementById('openingBalanceModal').addEventListener('click', (e) => {
            if (e.target.id === 'openingBalanceModal') e.target.classList.remove('show');
        });
        document.getElementById('openingBalanceModal').classList.add('show');
    };

    window.saveOpeningBalance = async function() {
        const date = document.getElementById('obDate').value || new Date().toISOString().split('T')[0];
        const codes = ['1111', '1120', '1121'];

        // New opening entries -- only for accounts that don't have one yet
        // (their plain "ob<code>" input only exists when unlocked).
        const newEntries = codes
            .map(code => {
                const input = document.getElementById(`ob${code}`);
                return input ? { code, amount: parseFloat(input.value) || 0 } : null;
            })
            .filter(e => e && e.amount > 0);

        // Adjustments -- only for accounts whose "Adjust" panel was opened
        // and edited to a different total than what's already on record.
        const adjustments = codes
            .map(code => {
                const input = document.getElementById(`obAdjust${code}`);
                if (!input) return null;
                const newAmount = parseFloat(input.value);
                if (isNaN(newAmount) || newAmount < 0) return null;
                const existing = getExistingOpeningBalance(code);
                const delta = newAmount - existing;
                if (Math.abs(delta) < 0.01) return null;
                return { code, delta, newAmount };
            })
            .filter(Boolean);

        if (newEntries.length === 0 && adjustments.length === 0) {
            showToast('Enter an opening balance, or change an Adjust amount, for at least one account', 'error');
            return;
        }

        const btn = document.getElementById('saveOpeningBalanceBtn');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            for (const entry of newEntries) {
                const journalNumber = `OPEN-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                const journal = {
                    entry_date: date,
                    reference: journalNumber,
                    description: `Opening balance - ${state.glAccounts[entry.code] || entry.code}`,
                    journal_number: journalNumber,
                    status: 'Posted',
                    created_at: new Date().toISOString()
                };
                const { data: journalData, error: jError } = await supabaseClient.from('journal_entries').insert([journal]).select();
                if (jError) throw jError;

                await supabaseClient.from('journal_lines').insert([
                    { journal_entry_id: journalData[0].id, account_code: entry.code, debit: entry.amount, credit: 0, description: 'Opening balance' },
                    { journal_entry_id: journalData[0].id, account_code: '3000', debit: 0, credit: entry.amount, description: `Opening balance - ${state.glAccounts[entry.code] || entry.code}` }
                ]);
            }

            for (const adj of adjustments) {
                const journalNumber = `ADJ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                const accountName = state.glAccounts[adj.code] || adj.code;
                const journal = {
                    entry_date: date,
                    reference: journalNumber,
                    description: `Adjustment to opening balance - ${accountName} (corrected to ${adj.newAmount.toFixed(2)})`,
                    journal_number: journalNumber,
                    status: 'Posted',
                    created_at: new Date().toISOString()
                };
                const { data: journalData, error: jError } = await supabaseClient.from('journal_entries').insert([journal]).select();
                if (jError) throw jError;

                // delta > 0: the corrected balance is HIGHER -- debit more
                // into the account, credit more into equity. delta < 0:
                // the reverse.
                const amount = Math.abs(adj.delta);
                const increasing = adj.delta > 0;
                await supabaseClient.from('journal_lines').insert([
                    {
                        journal_entry_id: journalData[0].id, account_code: adj.code,
                        debit: increasing ? amount : 0, credit: increasing ? 0 : amount,
                        description: `Adjustment to opening balance`
                    },
                    {
                        journal_entry_id: journalData[0].id, account_code: '3000',
                        debit: increasing ? 0 : amount, credit: increasing ? amount : 0,
                        description: `Adjustment to opening balance - ${accountName}`
                    }
                ]);
            }

            showToast('Opening balance(s) saved successfully!', 'success');
            closeModal('openingBalanceModal');
            await refreshCashData();
        } catch (error) {
            console.error('Error saving opening balance:', error);
            showToast('Error saving opening balance: ' + error.message, 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
        }
    };

    window.saveExchangeRate = async function() {
        const zmwPerUsd = parseFloat(document.getElementById('editZmwPerUsd').value);

        if (!zmwPerUsd || zmwPerUsd <= 0) {
            showToast('Please enter a valid exchange rate', 'error'); return;
        }

        try {
            // 🔥 FIX: zmw_to_usd is now always the mathematical inverse
            // of usd_to_zmw, computed here rather than entered
            // separately -- the two columns can no longer disagree.
            const { error } = await supabaseClient
                .from('exchange_rates')
                .insert([{ usd_to_zmw: zmwPerUsd, zmw_to_usd: 1 / zmwPerUsd, created_at: new Date().toISOString() }]);

            if (error) throw error;

            state.exchangeRate.zmwPerUsd = zmwPerUsd;
            updateExchangeRateDisplay();
            showToast('Exchange rate updated!', 'success');
            closeModal('exchangeRateModal');
        } catch (error) {
            console.error('Error saving exchange rate:', error);
            showToast('Error saving exchange rate: ' + error.message, 'error');
        }
    };

    // ============================================
    // GLOBAL HELPER FUNCTIONS
    // ============================================

    window.refreshCashData = async function() {
        await loadGLAccounts();
        await loadGLJournalLines();
        await loadExchangeRate();
        renderBalances();
        renderTransactions();
        updateExchangeRateDisplay();
    };

    window.closeModal = function(modalId) {
        const modal = document.getElementById(modalId);
        if (modal) modal.classList.remove('show');
    };

    window.showToast = function(message, type = 'success') {
        const existing = document.querySelector('#customToast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.id = 'customToast';
        const bgColor = type === 'success' ? '#059669' : type === 'error' ? '#dc2626' : '#2563eb';
        toast.style.cssText = `
            position: fixed; top: 20px; right: 20px; 
            padding: 16px 24px; border-radius: 8px; 
            color: white; font-weight: 500; z-index: 9999;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            animation: slideIn 0.3s ease;
            background: ${bgColor};
            max-width: 400px;
        `;
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    };

    // ============================================
    // UTILITY FUNCTIONS
    // ============================================

    function formatNumber(num) {
        return (num || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function updateConvertedAmount() {
        const from = document.getElementById('fromAccount').value;
        const to = document.getElementById('toAccount').value;
        const amount = parseFloat(document.getElementById('txAmount').value) || 0;
        const fromCurrency = getCurrency(from);
        const toCurrency = getCurrency(to);
        
        const exchangeGroup = document.getElementById('exchangeRateGroup');
        const convertedDisplay = document.getElementById('convertedAmountDisplay');
        const rateLabel = document.getElementById('txExchangeRateLabel');

        if (from && to && fromCurrency !== toCurrency && amount > 0) {
            exchangeGroup.style.display = 'block';
            if (rateLabel) rateLabel.textContent = '(ZMW per USD)';
            const toSymbol = getCurrencySymbol(to);
            const rate = parseFloat(document.getElementById('txExchangeRate').value) || state.exchangeRate.zmwPerUsd;
            // 🔥 FIX: same directional correction as saveTransfer() --
            // divide when converting ZMW into USD, multiply when
            // converting USD into ZMW, rather than always multiplying.
            const converted = fromCurrency === 'USD' ? amount * rate : amount / rate;
            document.getElementById('convertedAmountText').textContent = `${toSymbol} ${formatNumber(converted)}`;
            convertedDisplay.style.display = 'block';
        } else {
            exchangeGroup.style.display = 'none';
            convertedDisplay.style.display = 'none';
        }
    }

    // ============================================
    // TOAST CSS
    // ============================================
    if (!document.getElementById('customToastStyles')) {
        const style = document.createElement('style');
        style.id = 'customToastStyles';
        style.textContent = `
            @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
            @keyframes slideOut { from { transform: translateX(0); opacity: 1; } to { transform: translateX(100%); opacity: 0; } }
        `;
        document.head.appendChild(style);
    }

    // ============================================
    // DOWNLOADABLE STATEMENTS (Excel) - Cash in Hand, Bank ZMW, Bank USD
    // One line per ledger line, straight from the general ledger, with a
    // running balance and a yellow tick column to check against the real
    // bank / cash book. Kept in kwacha like the ledger; USD amounts are
    // in each line's description.
    // ============================================
    const STATEMENT_ACCOUNTS = {
        '1111': { sheet: 'Cash in Hand', title: 'Cash in Hand (ZMW)' },
        '1121': { sheet: 'Bank ZMW', title: 'Bank - ZMW' },
        '1120': { sheet: 'Bank USD', title: 'Bank - USD (in kwacha)' }
    };

    async function ensureExcelJsLoaded() {
        if (window.ExcelJS) return;
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Could not load the Excel library - check your internet connection.'));
            document.head.appendChild(s);
        });
        if (!window.ExcelJS) throw new Error('Excel library failed to load');
    }

    async function fetchStatementLines(code) {
        const PAGE_SIZE = 1000;
        let all = [], offset = 0;
        while (true) {
            const { data, error } = await supabaseClient
                .from('journal_lines')
                .select('id, debit, credit, description, created_at, journal_entries!inner(entry_date, journal_number, reference, description, status, created_at)')
                .eq('account_code', code)
                .eq('journal_entries.status', 'Posted')
                .order('created_at', { ascending: true })
                .order('id', { ascending: true })
                .range(offset, offset + PAGE_SIZE - 1);
            if (error) throw error;
            all = all.concat(data || []);
            if (!data || data.length < PAGE_SIZE) break;
            offset += PAGE_SIZE;
        }
        all.sort((a, b) =>
            String(a.journal_entries.entry_date).localeCompare(String(b.journal_entries.entry_date)) ||
            String(a.journal_entries.created_at).localeCompare(String(b.journal_entries.created_at)) ||
            String(a.created_at).localeCompare(String(b.created_at)));
        return all;
    }

    // Supplier name and USD detail for supplier-payment references.
    async function fetchPaymentNarrations(refs) {
        const payRefs = [...new Set(refs.filter(r => /^PAY-/.test(r || '')))];
        const out = {};
        for (let i = 0; i < payRefs.length; i += 100) {
            const chunk = payRefs.slice(i, i + 100);
            const { data: pays } = await supabaseClient.from('payments').select('payment_number, supplier_id, amount_usd, exchange_rate').in('payment_number', chunk);
            const ids = [...new Set((pays || []).map(p => p.supplier_id).filter(Boolean))];
            let names = {};
            if (ids.length) {
                const { data: sups } = await supabaseClient.from('suppliers').select('id, name').in('id', ids);
                (sups || []).forEach(s => { names[s.id] = s.name; });
            }
            (pays || []).forEach(p => {
                const usd = Number(p.amount_usd) || 0;
                out[p.payment_number] = 'Supplier payment - ' + (names[p.supplier_id] || '') +
                    (usd > 0 ? ` (USD ${usd.toLocaleString('en-US', { minimumFractionDigits: 2 })} @ ${Number(p.exchange_rate)})` : '');
            });
        }
        return out;
    }

    // Turns raw ledger lines into statement rows (pure function).
    function buildStatementRows(lines, narr, from, to) {
        let bf = 0;
        const rows = [];
        lines.forEach(l => {
            const d = l.journal_entries.entry_date;
            const dr = Number(l.debit) || 0, cr = Number(l.credit) || 0;
            if (from && d < from) { bf += dr - cr; return; }
            if (to && d > to) return;
            const ref = l.journal_entries.reference || l.journal_entries.journal_number || '';
            const text = narr[ref] || l.journal_entries.description || l.description || '';
            rows.push({ date: d, ref, text, dr, cr });
        });
        return { bf: Math.round(bf * 100) / 100, rows };
    }

    function buildStatementsWorkbook(ExcelJS, sheets, from, to) {
        const wb = new ExcelJS.Workbook();
        const MONEY = '#,##0.00;[Red](#,##0.00);"-"';
        const today = new Date().toISOString().slice(0, 10);
        sheets.forEach(sh => {
            const ws = wb.addWorksheet(sh.sheet, { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }] });
            ws.getCell('A1').value = 'Griffins Medicals Limited - ' + sh.title;
            ws.getCell('A1').font = { name: 'Arial', bold: true, size: 14 };
            ws.getCell('A2').value = `Ledger statement ${from ? 'from ' + from : 'from the start'} ${to ? 'to ' + to : 'to ' + today} - kwacha. Source: ERP general ledger, not the bank's own statement.`;
            ws.getCell('A2').font = { name: 'Arial', size: 10, color: { argb: 'FF475569' } };
            const heads = ['Date', 'Reference', 'Description', 'Money in (K)', 'Money out (K)', 'Balance (K)', 'On statement? (Y/N)', 'Statement ref / note'];
            const hr = ws.getRow(4);
            heads.forEach((h, i) => {
                const c = hr.getCell(i + 1);
                c.value = h;
                c.font = { name: 'Arial', bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
                c.alignment = { horizontal: i > 2 ? 'center' : 'left', vertical: 'middle', wrapText: true };
            });
            hr.height = 30;
            let r = 5, bal = 0;
            const first = r;
            const put = (row, isBF) => {
                const x = ws.getRow(r);
                if (isBF) {
                    x.getCell(1).value = from ? new Date(from + 'T00:00:00') : null;
                    x.getCell(2).value = 'B/F';
                    x.getCell(3).value = 'Balance brought forward';
                    bal = row.amount;
                    x.getCell(6).value = { formula: 'D' + r + '-E' + r, result: bal };
                    x.getCell(4).value = bal >= 0 ? bal : null; x.getCell(5).value = bal < 0 ? -bal : null;
                    x.getCell(6).value = { formula: 'D' + r + '-E' + r, result: bal };
                } else {
                    x.getCell(1).value = new Date(row.date + 'T00:00:00');
                    x.getCell(2).value = row.ref;
                    x.getCell(3).value = row.text;
                    x.getCell(4).value = row.dr || null;
                    x.getCell(5).value = row.cr || null;
                    bal = Math.round((bal + row.dr - row.cr) * 100) / 100;
                    x.getCell(6).value = { formula: (r === first ? '' : 'F' + (r - 1) + '+') + 'D' + r + '-E' + r, result: bal };
                }
                x.getCell(1).numFmt = 'dd-mmm-yyyy';
                for (let c = 1; c <= 8; c++) {
                    const cell = x.getCell(c);
                    cell.font = { name: 'Arial', size: 10, bold: c === 6, color: c === 4 ? { argb: 'FF15803D' } : c === 5 ? { argb: 'FFB91C1C' } : undefined };
                    cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
                    if (c >= 4 && c <= 6) cell.numFmt = MONEY;
                    if (c >= 7) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF9C3' } };
                }
                x.getCell(7).alignment = { horizontal: 'center' };
                r++;
            };
            if (from && Math.abs(sh.bf) > 0.004) put({ amount: sh.bf }, true);
            sh.rows.forEach(row => put(row, false));
            const last = r - 1;
            const t = r + 1;
            const tr = ws.getRow(t);
            tr.getCell(3).value = 'TOTALS / CLOSING BALANCE';
            const sumIn = sh.rows.reduce((s, x) => s + x.dr, 0) + (sh.bf > 0 && from ? sh.bf : 0);
            const sumOut = sh.rows.reduce((s, x) => s + x.cr, 0) + (sh.bf < 0 && from ? -sh.bf : 0);
            tr.getCell(4).value = last >= first ? { formula: `SUM(D${first}:D${last})`, result: sumIn } : 0;
            tr.getCell(5).value = last >= first ? { formula: `SUM(E${first}:E${last})`, result: sumOut } : 0;
            tr.getCell(6).value = { formula: `D${t}-E${t}`, result: Math.round((sumIn - sumOut) * 100) / 100 };
            for (let c = 1; c <= 8; c++) {
                const cell = tr.getCell(c);
                cell.font = { name: 'Arial', size: 10, bold: true };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
                if (c >= 4 && c <= 6) cell.numFmt = MONEY;
            }
            [13, 22, 78, 16, 16, 16, 14, 32].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
            ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' };
        });
        return wb;
    }

    window.downloadStatements = async function (which) {
        const from = document.getElementById('stmtFrom')?.value || '';
        const to = document.getElementById('stmtTo')?.value || '';
        if (from && to && from > to) { showToast('The "From" date is after the "To" date.', 'error'); return; }
        const codes = which === 'all' ? ['1111', '1121', '1120'] : [which];
        const btns = document.querySelectorAll('.stmt-btn');
        btns.forEach(b => { b.disabled = true; });
        try {
            showToast('Preparing the statement...', 'success');
            await ensureExcelJsLoaded();
            const sheets = [];
            for (const code of codes) {
                const lines = await fetchStatementLines(code);
                const narr = await fetchPaymentNarrations(lines.map(l => l.journal_entries.reference));
                const built = buildStatementRows(lines, narr, from, to);
                sheets.push({ ...STATEMENT_ACCOUNTS[code], ...built });
            }
            const wb = buildStatementsWorkbook(window.ExcelJS, sheets, from, to);
            const buffer = await wb.xlsx.writeBuffer();
            const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const stamp = new Date().toISOString().slice(0, 10);
            a.download = (which === 'all' ? 'Cash_and_Bank_Statements' : 'Statement_' + STATEMENT_ACCOUNTS[which].sheet.replace(/ /g, '_')) + '_' + (from || 'start') + '_to_' + (to || stamp) + '.xlsx';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            showToast('Statement downloaded.', 'success');
        } catch (error) {
            console.error('Statement download failed:', error);
            showToast('Could not create the statement: ' + (error.message || error), 'error');
        } finally {
            btns.forEach(b => { b.disabled = false; });
        }
    };

    // ============================================
    // EVENT LISTENERS
    // ============================================

    function setupEventListeners() {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                document.querySelectorAll('.modal.show').forEach(modal => modal.classList.remove('show'));
            }
        });

        document.querySelectorAll('.modal').forEach(modal => {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('show');
            });
        });

        document.getElementById('fromAccount').addEventListener('change', updateConvertedAmount);
        document.getElementById('toAccount').addEventListener('change', updateConvertedAmount);
        document.getElementById('txAmount').addEventListener('input', updateConvertedAmount);
        document.getElementById('txExchangeRate').addEventListener('input', updateConvertedAmount);

        document.getElementById('accountFilter')?.addEventListener('change', function() {
            renderTransactions();
        });
        document.getElementById('startDate')?.addEventListener('change', function() {
            renderTransactions();
        });
        document.getElementById('endDate')?.addEventListener('change', function() {
            renderTransactions();
        });
    }

    // ============================================
    // INITIALIZE
    // ============================================
    await loadGLAccounts();
    await loadGLJournalLines();
    await loadExchangeRate();
    renderBalances();
    renderTransactions();
    updateExchangeRateDisplay();
    setupEventListeners();

    console.log("✅ Cash & Bank Management initialized successfully!");
})();