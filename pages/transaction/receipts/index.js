// ============================================
// RECEIVABLES MODULE - WITH PARTIAL PAYMENT SUPPORT
// ============================================

// 🔥 FIX: everything below is now wrapped in this IIFE. Previously
// `const safeToast = ...` (and the other top-level declarations) lived
// directly at script scope. If this script tag ever gets executed a second
// time on the same page — e.g. navigating to the Receivables screen twice
// in an SPA without a full reload — redeclaring a top-level `const` throws
// a hard SyntaxError immediately ("Identifier 'safeToast' has already been
// declared"), which aborts that entire script execution mid-way, including
// whatever DOM operation (like appendChild) happened to be running at that
// moment. Wrapping everything in its own function scope means each
// execution gets its own private `safeToast`, `parseNhimaCSV`, etc. with no
// collision possible, regardless of how many times the script runs.
(function() {

    const safeToast = (function() {
        let _toastLock = false; 
    
        return function(message, type = 'info') {
            if (_toastLock) return;
            _toastLock = true;
    
            if (typeof window.showToast === 'function' && window.showToast !== safeToast) {
                _toastLock = false;
                window.showToast(message, type);
                return;
            }
    
            let container = document.getElementById('receivableToastContainer');
            if (!container) {
                container = document.createElement('div');
                container.id = 'receivableToastContainer';
                container.style.cssText = 'position:fixed;top:20px;right:20px;z-index:99999;display:flex;flex-direction:column;gap:8px;';
                document.body.appendChild(container);
            }
    
            const colors = { success: '#10b981', error: '#dc2626', warning: '#f59e0b', info: '#2563eb' };
            const toast = document.createElement('div');
            toast.textContent = message;
            toast.style.cssText = `
                background: ${colors[type] || colors.info};
                color: white;
                padding: 10px 16px;
                border-radius: 6px;
                font-size: 0.85rem;
                box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                max-width: 320px;
            `;
            container.appendChild(toast);
            
            _toastLock = false; 
    
            setTimeout(() => {
                toast.style.transition = 'opacity 0.3s ease';
                toast.style.opacity = '0';
                setTimeout(() => toast.remove(), 300);
            }, 3000);
        };
    })();
    
    // ============================================
    // EXPOSE NHIMA SETTLEMENT FUNCTIONS TO GLOBAL SCOPE
    // ============================================
    
    window.openNhimaSettlementModal = function() {
        const modal = document.getElementById('nhimaSettlementModal');
        if (!modal) {
            console.error('NHIMA Settlement Modal not found.');
            safeToast('NHIMA Settlement Modal not found.', 'error');
            return;
        }
        
        document.getElementById('nhimaCsvFile').value = '';
        document.getElementById('nhimaSettlementDateCsv').value = new Date().toISOString().split('T')[0];
        modal.classList.add('show');
    };
    
    window.processNhimaSettlement = async function() {
        const fileInput = document.getElementById('nhimaCsvFile');
        const settlementDate = document.getElementById('nhimaSettlementDateCsv').value;
    
        if (!fileInput.files || fileInput.files.length === 0) {
            safeToast('Please select a CSV file', 'error');
            return;
        }
    
        if (!settlementDate) {
            safeToast('Please select a settlement date', 'error');
            return;
        }
    
        parseNhimaCSV(fileInput.files[0], async function(claims) {
            if (claims.length === 0) {
                safeToast('No valid claims found in CSV', 'error');
                return;
            }
    
            let successCount = 0, failCount = 0, skippedCount = 0;
            let errors = [];
    
            for (const claim of claims) {
                try {
                    if (!claim.claimNumber || claim.amount <= 0) {
                        skippedCount++;
                        continue;
                    }
    
                    console.log(`📝 Processing claim: ${claim.claimNumber} for ZK${claim.amount}`);
    
                    const { data: sale, error: saleError } = await supabaseClient
                        .from('sales')
                        .select('id, grand_total, credited_amount, customer_data, status')
                        .eq('claim_number', claim.claimNumber)
                        .maybeSingle();
    
                    if (saleError || !sale) {
                        console.warn(`⚠️ Claim ${claim.claimNumber} not found in sales table`);
                        failCount++;
                        errors.push(`Claim ${claim.claimNumber}: Not found in sales table`);
                        continue;
                    }
    
                    if (sale.status === 'Paid' || sale.status === 'Rejected') {
                        console.log(`⏭️ Claim ${claim.claimNumber} already processed (${sale.status})`);
                        skippedCount++;
                        continue;
                    }
    
                    let amountPaid = 0;
                    let finalStatus = sale.status || 'Pending';
    
                    if (claim.status === 'PAID' || claim.status === 'ACCEPTED') {
                        amountPaid = claim.amount;
                        finalStatus = 'Paid';
                    } else if (claim.status === 'PARTIAL' || claim.status === 'HALF') {
                        amountPaid = claim.amount;
                        finalStatus = 'Partial';
                    } else if (claim.status === 'REJECTED') {
                        amountPaid = 0;
                        finalStatus = 'Pending';
                    }
    
                    const customerData = sale.customer_data || {};
                    const nhimaNumber = customerData.nhima_number || claim.nhimaNumber || 'N/A';
                    const phone = customerData.phone || '';
                    const fullName = customerData.full_name || 'Unknown';
    
                    let customerId = null;
                    
                    if (nhimaNumber && nhimaNumber !== 'N/A') {
                        const { data: nhimaCustomer, error: nhimaError } = await supabaseClient
                            .from('customers')
                            .select('id, full_name, phone')
                            .eq('nhima_number', nhimaNumber)
                            .maybeSingle();
                        
                        if (!nhimaError && nhimaCustomer) {
                            customerId = nhimaCustomer.id;
                        }
                    }
                    
                    if (!customerId && phone) {
                        const { data: phoneCustomer, error: phoneError } = await supabaseClient
                            .from('customers')
                            .select('id, full_name, phone')
                            .eq('phone', phone)
                            .maybeSingle();
                        
                        if (!phoneError && phoneCustomer) {
                            customerId = phoneCustomer.id;
                        }
                    }
                    
                    if (!customerId && fullName && fullName !== 'Unknown') {
                        const { data: nameCustomer, error: nameError } = await supabaseClient
                            .from('customers')
                            .select('id, full_name, phone')
                            .eq('full_name', fullName)
                            .maybeSingle();
                        
                        if (!nameError && nameCustomer) {
                            customerId = nameCustomer.id;
                        }
                    }
                    
                    if (!customerId) {
                        console.log(`⚠️ No customer found for NHIMA ${nhimaNumber}, creating new customer`);
                        
                        const newPhone = phone || `NHIMA-${nhimaNumber}`;
                        const newFullName = fullName || 'NHIMA Customer';
                        
                        const { data: newCustomer, error: createError } = await supabaseClient
                            .from('customers')
                            .insert([{
                                full_name: newFullName,
                                phone: newPhone,
                                address: '',
                                customer_type: 'NHIMA',
                                nhima_number: nhimaNumber !== 'N/A' ? nhimaNumber : null,
                                created_at: new Date().toISOString(),
                                updated_at: new Date().toISOString()
                            }])
                            .select();
                        
                        if (!createError && newCustomer && newCustomer.length > 0) {
                            customerId = newCustomer[0].id;
                        } else {
                            console.error('❌ Failed to create customer:', createError);
                            errors.push(`Claim ${claim.claimNumber}: Failed to create customer - ${createError?.message || 'Unknown error'}`);
                            failCount++;
                            continue;
                        }
                    }
    
                    if (!customerId) {
                        errors.push(`Claim ${claim.claimNumber}: Could not get or create customer`);
                        failCount++;
                        continue;
                    }
    
                    if (amountPaid > 0) {
                        const receiptNumber = `NHIMA-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                        
                        const receiptData = {
                            receipt_number: receiptNumber,
                            receipt_date: settlementDate,
                            amount: amountPaid,
                            payment_method: 'Bank Transfer',
                            status: 'Received',
                            customer_type: 'NHIMA',
                            customer_id: customerId,
                            notes: `NHIMA Settlement: ${claim.status} - ${claim.claimNumber}`
                        };
    
                        if (claim.claimNumber) receiptData.nhima_claim_number = claim.claimNumber;
                        if (nhimaNumber && nhimaNumber !== 'N/A') receiptData.nhima_number = nhimaNumber;
    
                        const { data: receipt, error: receiptError } = await supabaseClient
                            .from('customer_receipts')
                            .insert([receiptData])
                            .select();
    
                        if (receiptError || !receipt || receipt.length === 0) {
                            console.error('❌ Receipt error:', receiptError);
                            errors.push(`Claim ${claim.claimNumber}: ${receiptError?.message || 'No receipt returned'}`);
                            failCount++;
                            continue;
                        }
    
                        const receiptId = receipt[0].id;
    
                        const linkData = {
                            receipt_id: receiptId,
                            sale_id: sale.id,
                            amount_paid: amountPaid,
                            payment_date: settlementDate,
                            payment_method: 'Bank Transfer',
                            status: amountPaid >= ((sale.grand_total || 0) - (sale.credited_amount || 0)) ? 'paid' : 'partial',
                            customer_id: customerId
                        };
    
                        if (claim.claimNumber) linkData.nhima_claim_number = claim.claimNumber;
                        if (nhimaNumber && nhimaNumber !== 'N/A') linkData.nhima_number = nhimaNumber;
    
                        const { error: linkError } = await supabaseClient
                            .from('customer_receipt_invoices')
                            .insert([linkData]);
    
                        if (linkError) {
                            console.error('❌ Link error:', linkError);
                            errors.push(`Claim ${claim.claimNumber}: ${linkError.message}`);
                            await supabaseClient.from('customer_receipts').delete().eq('id', receiptId);
                            failCount++;
                            continue;
                        }
    
                        await createReceiptGLEntry({
                            receipt_number: receiptNumber,
                            receipt_date: settlementDate,
                            amount: amountPaid,
                            payment_method: 'Bank Transfer',
                            customer_type: 'NHIMA'
                        });
                    }
    
                    if (claim.status === 'ACCEPTED' || claim.status === 'PAID') {
                        await supabaseClient.from('sales').update({ status: 'Paid' }).eq('id', sale.id);
                    } else if (claim.status === 'PARTIAL' || claim.status === 'HALF') {
                        await supabaseClient.from('sales').update({ status: 'Partial' }).eq('id', sale.id);
                    }
    
                    successCount++;
    
                } catch (error) {
                    console.error(`❌ Error processing claim ${claim.claimNumber}:`, error);
                    errors.push(`Claim ${claim.claimNumber}: ${error.message}`);
                    failCount++;
                }
            }
    
            let message = `Processed: ${successCount} Success, ${failCount} Failed, ${skippedCount} Skipped`;
            if (errors.length > 0) {
                message += `\n\nErrors:\n${errors.slice(0, 3).join('\n')}`;
                if (errors.length > 3) message += `\n... and ${errors.length - 3} more errors`;
            }
            safeToast(message, failCount > 0 ? 'warning' : 'success');
            
            document.getElementById('nhimaSettlementModal').classList.remove('show');
            await refreshReceivableList();
        });
    };
    
    function parseNhimaCSV(file, callback) {
        const reader = new FileReader();
        reader.onload = function(e) {
            const text = e.target.result;
            const lines = text.split('\n').filter(line => line.trim() !== '');
            
            if (lines.length < 2) {
                safeToast('CSV file is empty or missing header row', 'error');
                return;
            }
    
            const delimiter = lines[0].includes(';') ? ';' : ',';
            const headers = lines[0].split(delimiter).map(h => h.trim().replace(/^"|"$/g, '').toLowerCase());
            
            const claimIndex = headers.findIndex(h => h.includes('claim') || h.includes('claimnumber'));
            const nhimaIndex = headers.findIndex(h => h.includes('nhima') || h.includes('nhimanumber'));
            const nameIndex = headers.findIndex(h => h.includes('patient') || h.includes('name') || h.includes('customer'));
            const amountIndex = headers.findIndex(h => h.includes('amount') || h.includes('total') || h.includes('balance'));
            const statusIndex = headers.findIndex(h => h.includes('status') || h.includes('result'));
            
            if (claimIndex === -1 || amountIndex === -1) {
                safeToast('CSV must contain "ClaimNumber" and "Amount" columns', 'error');
                return;
            }
    
            const data = [];
            for (let i = 1; i < lines.length; i++) {
                const values = lines[i].split(delimiter).map(v => v.trim().replace(/^"|"$/g, ''));
                if (values.length > Math.max(claimIndex, amountIndex)) {
                    const amount = parseFloat(values[amountIndex]) || 0;
                    if (amount > 0) {
                        data.push({
                            claimNumber: values[claimIndex] || '',
                            nhimaNumber: nhimaIndex !== -1 ? values[nhimaIndex] || '' : '',
                            patientName: nameIndex !== -1 ? values[nameIndex] || '' : '',
                            amount: amount,
                            status: statusIndex !== -1 ? values[statusIndex].toUpperCase() : 'ACCEPTED'
                        });
                    }
                }
            }
            
            console.log(`✅ Parsed ${data.length} claims from CSV`);
            callback(data);
        };
        reader.readAsText(file);
    }
    
    // ============================================
    // MAIN RECEIVABLES MODULE
    // ============================================
    
    window.initReceivablePage = async function initReceivablePage() {
        if (window._receivablesInitLock) return;
        window._receivablesInitLock = true;
    
        console.log("📊 Receivables module initializing...");
    
        if (typeof supabaseClient === 'undefined') {
            console.error("❌ supabaseClient is not defined.");
            window._receivablesInitLock = false;
            return;
        }
    
        // ============================================
        // CHART OF ACCOUNTS
        // ============================================
        
        const REQUIRED_ACCOUNTS = [
            { code: '1111', name: 'Cash in Hand (ZMW)', type: 'Asset', category: 'Current Asset', normal_balance: 'Debit' },
            { code: '1121', name: 'Bank - ZMW', type: 'Asset', category: 'Current Asset', normal_balance: 'Debit' },
            { code: '1200', name: 'Accounts Receivable', type: 'Asset', category: 'Current Asset', normal_balance: 'Debit' },
            { code: '1400', name: 'Inventory', type: 'Asset', category: 'Current Asset', normal_balance: 'Debit' },
            { code: '2100', name: 'Sales Tax Payable', type: 'Liability', category: 'Current Liability', normal_balance: 'Credit' },
            { code: '3000', name: 'Opening Balance Equity', type: 'Equity', category: 'Equity', normal_balance: 'Credit' },
            { code: '4001', name: 'Retail - NHIMA Sales', type: 'Revenue', category: 'Revenue', normal_balance: 'Credit' },
            { code: '4002', name: 'Retail - Regular Sales', type: 'Revenue', category: 'Revenue', normal_balance: 'Credit' },
            { code: '4003', name: 'Retail - Online Sales', type: 'Revenue', category: 'Revenue', normal_balance: 'Credit' },
            { code: '4004', name: 'Retail - Staff Sales', type: 'Revenue', category: 'Revenue', normal_balance: 'Credit' },
            { code: '5001', name: 'COGS - Retail', type: 'Expense', category: 'Cost of Goods Sold', normal_balance: 'Debit' }
        ];
    
        async function ensureChartOfAccounts() {
            try {
                let created = 0, existing = 0;
                for (const account of REQUIRED_ACCOUNTS) {
                    const { data: existingAccount } = await supabaseClient
                        .from('chart_of_accounts')
                        .select('code, name')
                        .eq('code', account.code)
                        .maybeSingle();
                    
                    if (existingAccount) { existing++; continue; }
                    
                    const { error: insertError } = await supabaseClient
                        .from('chart_of_accounts')
                        .insert([{
                            code: account.code,
                            name: account.name,
                            type: account.type,
                            category: account.category,
                            normal_balance: account.normal_balance,
                            created_at: new Date().toISOString()
                        }]);
                    
                    if (!insertError) created++;
                }
                console.log(`✅ Chart of Accounts: ${created} created, ${existing} existing`);
                return { created, existing };
            } catch (error) {
                console.error('Error ensuring chart of accounts:', error);
                return { created: 0, existing: 0 };
            }
        }
    
        async function getAccountCodesFromChartOfAccounts() {
            try {
                await ensureChartOfAccounts();
                const accountNames = REQUIRED_ACCOUNTS.map(a => a.name);
                const { data: accounts, error } = await supabaseClient
                    .from('chart_of_accounts')
                    .select('code, name')
                    .in('name', accountNames);
                
                if (error) throw error;
                
                const accountMap = {};
                accounts.forEach(acc => {
                    const key = acc.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
                    accountMap[key] = acc.code;
                });
                
                return {
                    cash_zmw: accountMap['cash_in_hand_zmw'] || '1111',
                    bank_zmw: accountMap['bank_zmw'] || '1121',
                    accounts_receivable: accountMap['accounts_receivable'] || '1200',
                    inventory: accountMap['inventory'] || '1400',
                    sales_tax_payable: accountMap['sales_tax_payable'] || '2100',
                    opening_balance_equity: accountMap['opening_balance_equity'] || '3000',
                    retail_nhima_sales: accountMap['retail_nhima_sales'] || '4001',
                    retail_regular_sales: accountMap['retail_regular_sales'] || '4002',
                    retail_online_sales: accountMap['retail_online_sales'] || '4003',
                    retail_staff_sales: accountMap['retail_staff_sales'] || '4004',
                    cogs_retail: accountMap['cogs_retail'] || '5001'
                };
            } catch (error) {
                console.error('Error fetching account codes:', error);
                return {
                    cash_zmw: '1111',
                    bank_zmw: '1121',
                    accounts_receivable: '1200',
                    inventory: '1400',
                    sales_tax_payable: '2100',
                    opening_balance_equity: '3000',
                    retail_nhima_sales: '4001',
                    retail_regular_sales: '4002',
                    retail_online_sales: '4003',
                    retail_staff_sales: '4004',
                    cogs_retail: '5001'
                };
            }
        }
    
        // ============================================
        // UTILITIES
        // ============================================
    
        function formatNumber(num) {
            const n = Number(num) || 0;
            return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        }
    
        function formatDate(dateStr) {
            if (!dateStr) return '-';
            try {
                return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            } catch { return dateStr; }
        }
    
        // ============================================
        // GLOBAL STATE
        // ============================================
        const state = {
            customers: [],
            regularCustomers: [],
            nhimaMembers: [],
            wholesaleCustomers: [],
            receipts: [],
            sales: [],
            customerReceiptInvoices: [],
            currentStatementData: null,
            currentReceiptData: null,
            currentRetailCustomerId: null,
            currentWholesaleCustomerId: null,
            nhimaReconcile: null,
            // 🔥 ADDED: the outstanding invoices/opening-balance items
            // currently listed in each receipt modal's "Invoice / Balance"
            // dropdown (see getOutstandingReceivableItems() /
            // populateReceiptInvoiceSelect() below) -- kept here so
            // onReceiptInvoiceSelect() and the save functions can look up
            // what a selected option actually refers to without re-deriving
            // it from the DOM.
            currentReceiptInvoiceItems: { retail: [], wholesale: [] },
            // 🔥 ADDED: the 51,242,061.49 pre-1-Sept-2026 NHIMA receivable
            // backlog (posted as a one-time ledger opening entry, not tied
            // to any real claim/sale) -- see loadNhimaOpeningBalance().
            nhimaOpeningBalanceAmount: 0
        };

        // 🔥 ADDED: identifies the pre-1-Sept-2026 NHIMA opening balance,
        // both on its ledger entry (journal_entries.reference) and on any
        // customer_receipts/customer_receipt_invoices rows recording a
        // payment against it (nhima_claim_number) -- see
        // loadNhimaOpeningBalance() and processNhimaBulkSettlement().
        const NHIMA_OPENING_BALANCE_REFERENCE = 'OPENING-NHIMA-AR-2026';
    
        // ============================================
        // LOAD DATA
        // ============================================

        // 🔥 FIX: THE REAL BUG BEHIND "LUSAKA HEALTHCARE NOT SHOWING IN
        // RECEIVABLE" -- every loader below used a single bare
        // `.select('*')...` with no `.range()`. Supabase/PostgREST caps an
        // unranged select at 1000 rows per request by default -- it does
        // NOT error or warn, it just silently returns the first 1000 rows
        // in whatever order was requested and drops the rest. Confirmed
        // directly against the data: `sales` currently has 1,270 rows, and
        // Lusaka's K7,600 credit sale was row #1,019 by created_at ascending
        // -- past the 1000-row cutoff -- so loadSales() never loaded it at
        // all. It wasn't just Lusaka: EVERY sale after that cutoff (currently
        // ~252 of them, growing every day) was invisible to this entire
        // page -- NHIMA claims, Retail receivables, and Wholesale
        // receivables alike -- not just this one customer. `customers`
        // (1,169 rows) and `nhima_members` (1,178 rows) are past the same
        // 1000-row cliff too, ordered by name ascending, so some
        // alphabetically-later customers/members were silently missing as
        // well. This helper pages through with `.range()` until a page
        // comes back shorter than the page size, so every loader below now
        // reliably gets ALL rows regardless of how large these tables grow.
        async function fetchAllRows(tableName, selectCols, orderColumn, ascending) {
            const pageSize = 1000;
            let allRows = [];
            let from = 0;
            while (true) {
                const { data, error } = await supabaseClient
                    .from(tableName)
                    .select(selectCols)
                    .order(orderColumn, { ascending })
                    .range(from, from + pageSize - 1);
                if (error) throw error;
                if (!data || data.length === 0) break;
                allRows = allRows.concat(data);
                if (data.length < pageSize) break;
                from += pageSize;
            }
            return allRows;
        }

        async function loadCustomers() {
            try {
                const [nhimaMembers, regularCustomers, wholesaleCustomers] = await Promise.all([
                    fetchAllRows('nhima_members', '*', 'full_name', true),
                    fetchAllRows('customers', '*', 'full_name', true),
                    fetchAllRows('wholesale_customers', '*', 'customer_name', true)
                ]);

                state.nhimaMembers = nhimaMembers || [];
                state.regularCustomers = regularCustomers || [];
                state.wholesaleCustomers = wholesaleCustomers || [];
    
                const allCustomers = [];
    
                state.nhimaMembers.forEach(c => {
                    allCustomers.push({
                        ...c,
                        _source: 'nhima',
                        _type: 'RETAIL',
                        _subType: 'NHIMA',
                        _displayName: c.full_name,
                        _id: `nhima_${c.id}`,
                        _customerId: c.id,
                        _phone: c.phone || '',
                        _address: c.address || '',
                        _identifier: c.nhima_number
                    });
                });
    
                state.regularCustomers.forEach(c => {
                    allCustomers.push({
                        ...c,
                        _source: 'customers',
                        _type: 'RETAIL',
                        _subType: c.customer_type || 'REGULAR',
                        _displayName: c.full_name,
                        _id: `customer_${c.id}`,
                        _customerId: c.id,
                        _phone: c.phone || '',
                        _address: c.address || '',
                        _identifier: c.phone
                    });
                });
    
                state.wholesaleCustomers.forEach(c => {
                    allCustomers.push({
                        ...c,
                        _source: 'wholesale',
                        _type: 'WHOLESALE',
                        _subType: c.customer_type || 'REGULAR',
                        _displayName: c.customer_name,
                        _id: `wholesale_${c.id}`,
                        _customerId: c.id,
                        _phone: c.phone || '',
                        _address: c.address || '',
                        _identifier: c.phone
                    });
                });
    
                state.customers = allCustomers;
                console.log(`✅ Loaded ${state.customers.length} customers`);
                return state.customers;
            } catch (error) {
                console.error('Error loading customers:', error);
                state.customers = [];
                return [];
            }
        }
    
        async function loadReceipts() {
            try {
                // 🔥 FIX: see fetchAllRows() above -- paginated so a growing
                // customer_receipts table can never silently lose rows past
                // the 1000-row default cap the way sales/customers/
                // nhima_members were.
                const data = await fetchAllRows('customer_receipts', '*', 'receipt_date', false);
                state.receipts = data || [];
                console.log(`✅ Loaded ${state.receipts.length} receipts`);
                return state.receipts;
            } catch (error) {
                console.warn('Error loading receipts:', error);
                state.receipts = [];
                return [];
            }
        }

        async function loadSales() {
            try {
                // 🔥 FIX: THE core fix for "Lusaka Healthcare not showing in
                // Receivable" -- see fetchAllRows() above. This used to be a
                // single unranged `.select('*')`, which silently capped at
                // the first 1000 sales (oldest-first) and dropped every sale
                // after that -- currently ~252 of them, including Lusaka's.
                const data = await fetchAllRows('sales', '*', 'created_at', true);

                // Credit notes: every page below works on what is still owed, so
                // grand_total becomes the NET of credit notes (gross_total keeps the
                // original invoice amount for the statement).
                state.sales = (data || []).map(sx => {
                    const cr = Number(sx.credited_amount) || 0;
                    return cr ? Object.assign({}, sx, { gross_total: sx.grand_total, grand_total: (Number(sx.grand_total) || 0) - cr }) : sx;
                });
                try {
                    state.saleCreditNotes = (await fetchAllRows('sale_credit_notes', '*', 'created_at', true)) || [];
                } catch (cnErr) {
                    console.warn('Could not load credit notes:', cnErr);
                    state.saleCreditNotes = [];
                }

                console.log(`✅ Loaded ${state.sales.length} total sales`);
                return state.sales;
            } catch (error) {
                console.warn('Error loading sales:', error);
                state.sales = [];
                return [];
            }
        }

        async function loadCustomerReceiptInvoices() {
            try {
                // 🔥 FIX: see fetchAllRows() above -- same protection against
                // silent 1000-row truncation as the other loaders.
                const data = await fetchAllRows('customer_receipt_invoices', '*', 'created_at', true);
                state.customerReceiptInvoices = data || [];
                console.log(`✅ Loaded ${state.customerReceiptInvoices.length} receipt-invoice links`);
                return state.customerReceiptInvoices;
            } catch (error) {
                console.warn('Error loading receipt-invoice links:', error);
                state.customerReceiptInvoices = [];
                return [];
            }
        }
    
        // 🔥 ADDED: reads the pre-1-Sept-2026 NHIMA opening receivable
        // balance straight off its own ledger entry (journal_entries.reference
        // = 'OPENING-NHIMA-AR-2026', posted 2026-08-31: Dr Accounts
        // Receivable 1200 / Cr Opening Balance Equity 3000) instead of
        // hardcoding the number here, so this page and the ledger can never
        // silently drift apart on what the opening figure actually is. This
        // backlog has no underlying sale/claim record -- it's a lump sum --
        // so it's surfaced as one synthetic line in calculateNhimaReceivables()
        // below rather than as an itemized claim.
        async function loadNhimaOpeningBalance() {
            try {
                const { data: entries, error: entryError } = await supabaseClient
                    .from('journal_entries')
                    .select('id')
                    .eq('reference', NHIMA_OPENING_BALANCE_REFERENCE)
                    .limit(1);
                if (entryError || !entries || entries.length === 0) {
                    state.nhimaOpeningBalanceAmount = 0;
                    return;
                }
                const { data: lines, error: lineError } = await supabaseClient
                    .from('journal_lines')
                    .select('debit')
                    .eq('journal_entry_id', entries[0].id)
                    .eq('account_code', '1200');
                if (lineError || !lines || lines.length === 0) {
                    state.nhimaOpeningBalanceAmount = 0;
                    return;
                }
                state.nhimaOpeningBalanceAmount = lines.reduce((sum, l) => sum + (l.debit || 0), 0);
                console.log(`✅ NHIMA opening balance loaded: ZK${state.nhimaOpeningBalanceAmount}`);
            } catch (error) {
                console.warn('Error loading NHIMA opening balance:', error);
                state.nhimaOpeningBalanceAmount = 0;
            }
        }

        // ============================================
        // CALCULATE RECEIVABLES
        // ============================================

        function calculateNhimaReceivables() {
            // 🔥 FIX: a QUOTATION was never excluded here -- a quotation is
            // not a sale at all (nothing has been billed or delivered yet),
            // so it can never be a real receivable, but nothing filtered
            // it out and a NHIMA quotation with a claim number would count
            // as an outstanding claim like any real invoice. `is_quotation`
            // is the authoritative flag (set at save time in Retail POS),
            // so exclude it explicitly rather than relying on `status`
            // alone.
            const nhimaSales = state.sales.filter(sale =>
                sale.client_sub_type === 'NHIMA' &&
                sale.claim_number && sale.claim_number.trim() !== '' &&
                sale.status !== 'Paid' && sale.status !== 'Rejected' &&
                !sale.is_quotation
            );
    
            // 🔥 FIX: this used to match payments to sales by comparing
            // claim_number TEXT -- confirmed against live data that this
            // breaks the moment two different sales happen to share the
            // same claim number (which nothing currently prevents). A
            // payment recorded against ONE specific sale would get applied
            // to BOTH sales sharing that claim number, silently marking the
            // second one "Settled" even though it was never actually paid.
            //
            // customer_receipt_invoices already links a payment to exactly
            // one sale by its real ID (confirmed directly against the data:
            // a receipt applied to sale X has a row here with that exact
            // sale_id, not just a matching claim number text). Matching on
            // that instead makes this immune to claim-number collisions
            // entirely, whether or not the save-time uniqueness check below
            // ever gets bypassed somehow.
            const saleIds = new Set(nhimaSales.map(s => s.id));
            const relevantInvoiceLinks = (state.customerReceiptInvoices || []).filter(link =>
                saleIds.has(link.sale_id)
            );
    
            const paidBySaleId = {};
            relevantInvoiceLinks.forEach(link => {
                paidBySaleId[link.sale_id] = (paidBySaleId[link.sale_id] || 0) + (link.amount_paid || 0);
            });
    
            let totalSales = 0, totalReceived = 0;
            nhimaSales.forEach(s => totalSales += s.grand_total || 0);
            Object.values(paidBySaleId).forEach(amt => totalReceived += amt);

            const claimDetails = nhimaSales.map(sale => {
                const paidAmount = paidBySaleId[sale.id] || 0;
                const balance = Math.max(0, (sale.grand_total || 0) - paidAmount);
                return {
                    saleId: sale.id,
                    claimNumber: sale.claim_number || 'N/A',
                    nhimaNumber: sale.customer_data?.nhima_number || 'N/A',
                    customerName: sale.customer_data?.full_name || 'Unknown',
                    date: sale.created_at,
                    amount: sale.grand_total || 0,
                    paidAmount: paidAmount,
                    balance: balance,
                    isSettled: balance <= 0.01,
                    status: balance <= 0.01 ? 'Settled' : (sale.status || 'Pending')
                };
            });

            // 🔥 ADDED: the pre-1-Sept-2026 opening balance has no
            // underlying sale/claim record (it's a lump sum posted straight
            // to the ledger -- see loadNhimaOpeningBalance()), so it's
            // folded in here as one synthetic claim line rather than an
            // itemized one. Payments against it are tracked via
            // customer_receipt_invoices rows carrying
            // nhima_claim_number = NHIMA_OPENING_BALANCE_REFERENCE and
            // sale_id = null (see processNhimaBulkSettlement), NOT by
            // creating a fake `sales` row -- a real sales row would also
            // inflate the Dashboard/Daily Report/Sales Report by the same
            // amount, which would be wrong since this isn't new revenue.
            const openingBalanceOriginal = state.nhimaOpeningBalanceAmount || 0;
            if (openingBalanceOriginal > 0.01) {
                const openingBalancePaid = (state.customerReceiptInvoices || [])
                    .filter(link => link.nhima_claim_number === NHIMA_OPENING_BALANCE_REFERENCE)
                    .reduce((sum, link) => sum + (link.amount_paid || 0), 0);
                const openingBalanceRemaining = Math.max(0, openingBalanceOriginal - openingBalancePaid);

                totalSales += openingBalanceOriginal;
                totalReceived += openingBalancePaid;

                claimDetails.unshift({
                    saleId: null,
                    isOpeningBalance: true,
                    claimNumber: 'Opening Balance (pre-Sept 2026)',
                    nhimaNumber: 'N/A',
                    customerName: 'NHIMA - aggregate pre-Sept 2026 backlog',
                    date: '2026-08-31',
                    amount: openingBalanceOriginal,
                    paidAmount: openingBalancePaid,
                    balance: openingBalanceRemaining,
                    isSettled: openingBalanceRemaining <= 0.01,
                    status: openingBalanceRemaining <= 0.01 ? 'Settled' : 'Pending'
                });
            }

            // 🔥 FIX: Ensure outstanding never goes negative
            const receivable = Math.max(0, totalSales - totalReceived);

            return {
                totalSales, totalReceived, receivable,
                hasReceivable: receivable > 0.01,
                claimDetails,
                count: claimDetails.length
            };
        }
    
        function calculateRetailReceivables() {
            const retailSubTypes = ['REGULAR', 'ONLINE', 'STAFF'];
            // 🔥 FIX: THE BIG BUG -- this used to include EVERY retail sale
            // regardless of how it was paid, so a Cash (or Bank Transfer /
            // Airtel Money) sale -- fully paid at the till, with its own
            // Debit Cash / Credit Sales journal entry already posted the
            // moment it was saved in the POS -- showed up here as if the
            // full amount were still owed. Clicking "Receive" on one of
            // those posted a SECOND, bogus payment entry for money that
            // was already accounted for, on top of an Accounts Receivable
            // credit that was never actually debited in the first place
            // (because a Cash sale never touches AR at all). Confirmed
            // directly against the data: every current REGULAR sale is
            // payment.type "Cash" with status "COMPLETED", so all 9 of
            // them were incorrectly sitting in this list.
            //
            // Only a 'Credit' sale ever creates a real receivable -- that's
            // the one case where the POS debited Accounts Receivable
            // instead of Cash/Bank at the time of sale (see retail's
            // saveTransaction() accounting block), so it's the only case
            // where a LATER "Receive Payment" here is correct at all.
            // 🔥 FIX: THIRD bug found alongside the two above -- a
            // QUOTATION was never excluded either. A quotation can be
            // saved with the payment-type dropdown left on "Credit" and a
            // status other than Paid/Rejected (it's simply "QUOTATION"),
            // so it passed straight through this filter as if it were a
            // real unpaid Credit sale -- a customer's name showing up here
            // that hasn't actually bought anything yet is exactly this:
            // a draft quotation, not a receivable. `is_quotation` is the
            // authoritative flag (set at save time in Retail POS) so this
            // excludes it explicitly rather than relying on `status` text
            // matching alone.
            // 🔥 FIX: THE "UNKNOWN" GHOST RECEIVABLE (found 2026-09-11) --
            // this filter only ever checked client_sub_type, never
            // client_type. WHOLESALE sales use the exact same sub-type
            // vocabulary (REGULAR/ONLINE/STAFF) as Retail, so a WHOLESALE
            // credit sale (confirmed: GWH-2026-931995-1786, K99,000 to
            // Livingstone University Teaching Hospital, sub_type REGULAR)
            // was leaking into this RETAIL calculation too -- double
            // counted, once correctly under Wholesale Receivables and once
            // wrongly here. Its wholesale customer_data uses `customer_name`
            // (not `full_name`) and only exists under `_source ===
            // 'wholesale'`, so the lookup below always failed and fell back
            // to the generic { _displayName: 'Unknown', _customerId: null }
            // placeholder -- explaining the mystery "Unknown" row. Worse,
            // that placeholder's `_customerId: null` then coincidentally
            // matched every OTHER unrelated receipt in the system that also
            // has a null customer_id (real wholesale receipts always do,
            // since they're linked via wholesale_customer_id instead) --
            // confirmed via the data: 2 such receipts totalling
            // K30,758.54 were being silently subtracted from this phantom
            // entry, landing on exactly the K68,241.46 shown on screen
            // (K99,000 - K30,758.54). Restricting to client_type === 'RETAIL'
            // removes the wholesale sale from this list entirely, and the
            // null-matching guard a few lines down (see 🔥 FIX there) stops
            // any future unmatched customer from silently absorbing
            // unrelated receipts the same way.
            const retailSales = state.sales.filter(sale =>
                sale.client_type === 'RETAIL' &&
                retailSubTypes.includes(sale.client_sub_type) &&
                sale.payment?.type === 'Credit' &&
                sale.status !== 'Paid' && sale.status !== 'Rejected' &&
                !sale.is_quotation
            );
    
            const customerMap = {};
            retailSales.forEach(sale => {
                const data = sale.customer_data || {};
                const key = data.phone || data.full_name || 'unknown';
                if (!customerMap[key]) {
                    // 🔥 FIX: SECOND bug found alongside the Cash-sale one --
                    // this searched state.customers (which merges NHIMA
                    // members + regular customers + wholesale customers
                    // into one array, NHIMA members listed FIRST) with no
                    // _source filter at all. If an NHIMA member happened to
                    // share a phone number or name with this REGULAR/
                    // ONLINE/STAFF customer, .find() matched the NHIMA
                    // record instead -- which is exactly why "NHIMA" badges
                    // were showing up under Retail Receivables. Worse, it
                    // also meant this entry's _customerId pointed at the
                    // WRONG customer, so payments looked up via
                    // state.receipts.filter(r => r.customer_id ===
                    // entry.customer._customerId) below could get matched
                    // to the wrong person's receipts. Scoped to
                    // _source === 'customers' now -- the same scoping
                    // calculateWholesaleReceivables() already correctly
                    // does for its own lookup (_source === 'wholesale').
                    const customer = state.customers.find(c => c._source === 'customers' && (c.phone === data.phone || c.full_name === data.full_name));
                    customerMap[key] = {
                        customer: customer || {
                            _displayName: data.full_name || 'Unknown',
                            _phone: data.phone || '',
                            _customerId: null,
                            _source: 'unknown',
                            _type: 'RETAIL',
                            _subType: 'REGULAR'
                        },
                        sales: [],
                        totalSales: 0,
                        totalReceived: 0,
                        opening_balance_zmw: customer?.opening_balance_zmw || 0,
                        receipts: []
                    };
                }
                customerMap[key].sales.push(sale);
                customerMap[key].totalSales += sale.grand_total || 0;
            });

            // 🔥 FIX: a customer who has an opening balance but has never
            // actually made a sale was completely invisible here --
            // customerMap above is only ever populated by walking
            // retailSales, so onboarding someone with just an opening
            // balance (no sales entry) never surfaced any receivable at
            // all, no matter how large. Add any such customer explicitly
            // now, as long as they're not already present via a sale.
            state.customers
                .filter(c => c._source === 'customers' && (c.opening_balance_zmw || 0) > 0)
                .forEach(customer => {
                    const alreadyPresent = Object.values(customerMap).some(entry => entry.customer._customerId === customer._customerId);
                    if (alreadyPresent) return;
                    customerMap[`ob_retail_${customer._customerId}`] = {
                        customer,
                        sales: [],
                        totalSales: 0,
                        totalReceived: 0,
                        opening_balance_zmw: customer.opening_balance_zmw || 0,
                        receipts: []
                    };
                });

            Object.values(customerMap).forEach(entry => {
                // 🔥 FIX: `r.customer_id === entry.customer._customerId` used
                // to run even when _customerId was null (an unmatched
                // customer) -- that silently matched every OTHER receipt in
                // the whole system that also happens to have a null
                // customer_id (every wholesale receipt qualifies, since
                // those are linked via wholesale_customer_id instead). See
                // the retailSales fix above for the real-data case this
                // caused. An unmatched customer has no reliable id to match
                // receipts against at all, so it gets none rather than a
                // random unrelated set.
                const receipts = entry.customer._customerId
                    ? state.receipts.filter(r => r.customer_id === entry.customer._customerId)
                    : [];
                receipts.forEach(r => entry.totalReceived += r.amount || 0);
                entry.receipts = receipts;
                entry.receivable = entry.opening_balance_zmw + entry.totalSales - entry.totalReceived;
                entry.hasReceivable = entry.receivable > 0.01;
            });

            return Object.values(customerMap).filter(c => c.hasReceivable);
        }

        function calculateWholesaleReceivables() {
            // 🔥 FIX: same bug as calculateRetailReceivables() above --
            // wholesale uses the identical payment.type convention
            // ('Credit' | 'Cash' | 'Bank Transfer' | ...), so a Cash/Bank
            // wholesale sale was being counted as fully outstanding here
            // too, even though it was already paid and posted at time of
            // sale. Only 'Credit' sales are real receivables.
            //
            // 🔥 FIX: same QUOTATION bug as Retail/NHIMA above -- a
            // wholesale QUOTATION left on payment-type "Credit" (nothing
            // has actually been billed yet) was showing up in this list
            // as if it were a real outstanding invoice. Excluded via
            // `is_quotation`, the authoritative flag set at save time.
            const wholesaleSales = state.sales.filter(sale =>
                sale.client_type === 'WHOLESALE' &&
                sale.payment?.type === 'Credit' &&
                sale.status !== 'Paid' && sale.status !== 'Rejected' &&
                !sale.is_quotation
            );
    
            const customerMap = {};
            wholesaleSales.forEach(sale => {
                const data = sale.customer_data || {};
                const key = data.id || data.phone || 'unknown';
                if (!customerMap[key]) {
                    const customer = state.customers.find(c => 
                        c._source === 'wholesale' && (c.id === data.id || c.phone === data.phone)
                    );
                    customerMap[key] = {
                        customer: customer || {
                            _displayName: data.customer_name || data.full_name || 'Unknown',
                            _phone: data.phone || '',
                            _customerId: data.id || null,
                            _source: 'wholesale',
                            _type: 'WHOLESALE',
                            _subType: data.customer_type || 'REGULAR'
                        },
                        sales: [],
                        totalSales: 0,
                        totalReceived: 0,
                        opening_balance_zmw: customer?.opening_balance_zmw || 0,
                        receipts: []
                    };
                }
                customerMap[key].sales.push(sale);
                customerMap[key].totalSales += sale.grand_total || 0;
            });

            // 🔥 FIX: same gap as calculateRetailReceivables() above -- a
            // wholesale customer onboarded with just an opening balance
            // and no sales yet (e.g. NIPPON HEALTH & BEAUTY CLINIC) never
            // appeared here at all, since customerMap is only ever built
            // by walking wholesaleSales. Add any such customer explicitly.
            state.customers
                .filter(c => c._source === 'wholesale' && (c.opening_balance_zmw || 0) > 0)
                .forEach(customer => {
                    const alreadyPresent = Object.values(customerMap).some(entry => entry.customer._customerId === customer._customerId);
                    if (alreadyPresent) return;
                    customerMap[`ob_wholesale_${customer._customerId}`] = {
                        customer,
                        sales: [],
                        totalSales: 0,
                        totalReceived: 0,
                        opening_balance_zmw: customer.opening_balance_zmw || 0,
                        receipts: []
                    };
                });

            // 🔥 FIX (by request): a wholesale customer whose balance is
            // exactly zero -- e.g. LUSAKA HEALTHCARE PHARMACEUTICALS, whose
            // opening balance had just been paid off in full -- used to be
            // completely invisible here, same gap as the opening-balance
            // fix above but for every OTHER wholesale customer too: one
            // whose only sale was Cash (never enters wholesaleSales at all)
            // or who has no opening balance either never got added to
            // customerMap in the first place. Add every remaining wholesale
            // customer explicitly so they always appear in the list -- with
            // a statement always reachable via the customer-name link --
            // regardless of whether they currently owe anything.
            state.wholesaleCustomers.forEach(rawCustomer => {
                const customerId = rawCustomer.id;
                const alreadyPresent = Object.values(customerMap).some(entry => entry.customer._customerId === customerId);
                if (alreadyPresent) return;
                const customer = state.customers.find(c => c._source === 'wholesale' && c._customerId === customerId);
                customerMap[`all_wholesale_${customerId}`] = {
                    customer: customer || {
                        _displayName: rawCustomer.customer_name || 'Unknown',
                        _phone: rawCustomer.phone || '',
                        _customerId: customerId,
                        _source: 'wholesale',
                        _type: 'WHOLESALE',
                        _subType: rawCustomer.customer_type || 'REGULAR'
                    },
                    sales: [],
                    totalSales: 0,
                    totalReceived: 0,
                    opening_balance_zmw: rawCustomer.opening_balance_zmw || 0,
                    receipts: []
                };
            });

            Object.values(customerMap).forEach(entry => {
                // 🔥 FIX: same null-matching guard as calculateRetailReceivables()
                // above -- an unmatched customer's null _customerId must not
                // be allowed to match every OTHER receipt that also has a
                // null wholesale_customer_id (e.g. retail/NHIMA receipts).
                const receipts = entry.customer._customerId
                    ? state.receipts.filter(r => r.wholesale_customer_id === entry.customer._customerId)
                    : [];
                receipts.forEach(r => entry.totalReceived += r.amount || 0);
                entry.receipts = receipts;
                entry.receivable = entry.opening_balance_zmw + entry.totalSales - entry.totalReceived;
                entry.hasReceivable = entry.receivable > 0.01;
            });

            // 🔥 FIX (by request): previously `.filter(c => c.hasReceivable)`
            // hid every customer once their balance reached zero (or never
            // had one). Now every wholesale customer is returned -- sorted
            // with the largest outstanding balances first so the people who
            // actually owe money still surface at the top -- so a statement
            // can be pulled for anyone regardless of their current balance.
            return Object.values(customerMap).sort((a, b) => b.receivable - a.receivable);
        }

        // ============================================
        // 🔥 ADDED: PER-INVOICE RECEIPT SELECTION
        // ============================================
        // Previously both receipt modals only had one free-text "Amount to
        // Receive" that got silently auto-applied to whichever invoices
        // were oldest -- there was no way to actually SEE or CHOOSE which
        // invoice a payment was for (this is what showed up today as
        // "there is no reference for the invoice number" against DR JAVIA
        // MEDICAL CENTER's payment: it happened to land correctly since
        // there was only one open invoice each time, but nothing on screen
        // confirmed that). Now staff pick an invoice (or Opening Balance,
        // or "Entire Outstanding Balance" to keep the old auto-apply
        // behaviour) from a dropdown; picking one fills Amount with its
        // full remaining balance, still editable for a partial payment.

        // Shared by both Retail and Wholesale -- `customerIdField` is
        // which column customer_receipt_invoices uses for THIS side's
        // opening-balance rows ('customer_id' for retail, 'wholesale_
        // customer_id' for wholesale); everything else (sale_id lookups)
        // is identical between the two.
        function getOutstandingReceivableItems(customerData, customerIdField) {
            const items = [];

            const sortedSales = [...customerData.sales].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
            sortedSales.forEach(sale => {
                const paid = state.customerReceiptInvoices
                    .filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance)
                    .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                const remaining = (sale.grand_total || 0) - paid;
                if (remaining > 0.01) {
                    items.push({
                        key: `sale_${sale.id}`,
                        saleId: sale.id,
                        isOpening: false,
                        label: sale.sale_id || ('INV-' + String(sale.id).slice(0, 8)),
                        date: sale.created_at,
                        remaining
                    });
                }
            });

            if (customerData.opening_balance_zmw > 0) {
                const custId = customerData.customer._customerId;
                const paidOpening = custId
                    ? state.customerReceiptInvoices
                        .filter(ri => ri[customerIdField] === custId && ri.is_opening_balance === true)
                        .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0)
                    : 0;
                const remainingOpening = customerData.opening_balance_zmw - paidOpening;
                if (remainingOpening > 0.01) {
                    items.push({
                        key: 'opening',
                        saleId: null,
                        isOpening: true,
                        label: 'Opening Balance',
                        date: null,
                        remaining: remainingOpening
                    });
                }
            }

            return items;
        }

        // `side` is 'retail' or 'wholesale' -- picks which <select>/state
        // slot to populate (retailReceiptInvoice / wholesaleReceiptInvoice).
        function populateReceiptInvoiceSelect(side, customerData, customerIdField) {
            const select = document.getElementById(`${side}ReceiptInvoice`);
            const hint = document.getElementById(`${side}ReceiptInvoiceHint`);
            const amountInput = document.getElementById(`${side}ReceiptAmount`);
            if (!select) return;

            const items = getOutstandingReceivableItems(customerData, customerIdField);
            state.currentReceiptInvoiceItems[side] = items;

            let optionsHtml = '<option value="">-- Select an invoice or balance --</option>';
            if (items.length > 0) {
                optionsHtml += `<option value="all">Entire Outstanding Balance (ZK${formatNumber(customerData.receivable)}) -- apply oldest-first</option>`;
                items.forEach(item => {
                    const dateText = item.date ? new Date(item.date).toLocaleDateString() + ' -- ' : '';
                    optionsHtml += `<option value="${item.key}">${item.label} -- ${dateText}Due ZK${formatNumber(item.remaining)}</option>`;
                });
            }
            select.innerHTML = optionsHtml;

            if (hint) hint.textContent = items.length === 0 ? 'No open invoices or balance for this customer.' : '';
            if (amountInput) {
                amountInput.value = '';
                amountInput.removeAttribute('max');
            }
        }

        // Wired via onchange="onReceiptInvoiceSelect(this)" on both selects
        // -- reads which side it belongs to straight off the element's id
        // rather than needing a second parameter threaded through the HTML.
        window.onReceiptInvoiceSelect = function(select) {
            const side = select.id.startsWith('wholesale') ? 'wholesale' : 'retail';
            const amountInput = document.getElementById(`${side}ReceiptAmount`);
            const maxAmountLabel = document.getElementById(`${side}ReceiptMaxAmount`);
            if (!amountInput) return;

            const value = select.value;
            if (!value) {
                amountInput.value = '';
                amountInput.removeAttribute('max');
                return;
            }

            if (value === 'all') {
                const totalReceivable = state.currentReceiptInvoiceItems[side].reduce((sum, it) => sum + it.remaining, 0);
                amountInput.value = totalReceivable.toFixed(2);
                amountInput.max = totalReceivable.toFixed(2);
                if (maxAmountLabel) maxAmountLabel.textContent = `ZK${formatNumber(totalReceivable)}`;
                return;
            }

            const item = state.currentReceiptInvoiceItems[side].find(it => it.key === value);
            if (!item) return;
            // Defaults to the invoice's full remaining balance -- still a
            // normal editable number input, so typing a smaller figure
            // records a partial payment against exactly this invoice.
            amountInput.value = item.remaining.toFixed(2);
            amountInput.max = item.remaining.toFixed(2);
            if (maxAmountLabel) maxAmountLabel.textContent = `ZK${formatNumber(item.remaining)}`;
        };

        // ============================================
        // RENDER FUNCTIONS
        // ============================================
    
        // 🔥 CHANGED: this table is now VIEW-ONLY. No checkboxes, no selection,
        // nothing clickable — just the claims and their status, plus a Download
        // CSV button. Ticking claims off for settlement now happens exclusively
        // inside the "NHIMA Bulk" modal (openNhimaBulkModal), which is the only
        // place that renders `.nhima-claim-checkbox` inputs. Having the same
        // checkbox mechanism live in two places (this table AND the bulk modal)
        // was the source of the confusion — this table never actually did
        // anything with a checked box (updateNhimaSelection() already ignores
        // clicks here, see its own guard), so it was pure visual clutter that
        // looked like it should do something but didn't.
        function renderNhimaTable() {
            const data = calculateNhimaReceivables();
            const tbody = document.getElementById('nhimaReceivableTableBody');
            const countSpan = document.getElementById('nhimaCount');
    
            if (!tbody) return;
    
            // Inject a "Download CSV" button once, right next to the claim
            // count, so this view-only table still has a way to get the data
            // out (e.g. to prep the settlement CSV upload workflow).
            if (countSpan && !document.getElementById('nhimaDownloadCsvBtn')) {
                const dlBtn = document.createElement('button');
                dlBtn.id = 'nhimaDownloadCsvBtn';
                dlBtn.className = 'btn btn-sm btn-outline';
                dlBtn.style.cssText = 'margin-left:12px;background:transparent;color:#059669;border:1px solid #059669;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:0.75rem;';
                dlBtn.innerHTML = '<i class="fa-solid fa-file-csv"></i> Download CSV';
                dlBtn.onclick = () => window.exportNhimaClaims();
                countSpan.insertAdjacentElement('afterend', dlBtn);
            }
    
            if (data.claimDetails.length === 0) {
                tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:30px;color:#94a3b8;">
                    <i class="fa-regular fa-circle-check" style="font-size:1.5rem;display:block;margin-bottom:8px;color:#22c55e;"></i>
                    No NHIMA claims pending
                </td></tr>`;
                if (countSpan) countSpan.textContent = '0 claims';
                return;
            }
    
            const pendingClaims = data.claimDetails.filter(c => !c.isSettled);
    
            tbody.innerHTML = pendingClaims.map((claim) => {
                const statusColor = claim.isSettled ? '#10b981' : '#f59e0b';
                // 🔥 ADDED: highlight the aggregate pre-Sept-2026 opening-balance
                // line (see calculateNhimaReceivables()) so it reads as distinct
                // from a normal itemized claim -- selecting it for settlement
                // still only happens in the NHIMA Bulk modal, this table is
                // view-only.
                const rowBg = claim.isOpeningBalance ? 'background:#fef9e7;' : '';
                return `
                <tr style="${rowBg}">
                    <td><strong>${claim.claimNumber}</strong>${claim.isOpeningBalance ? ' <span style="font-size:0.7rem;color:#b45309;">(aggregate, not an itemized claim)</span>' : ''}</td>
                    <td>${claim.customerName}</td>
                    <td>${claim.nhimaNumber}</td>
                    <td style="text-align:right;">ZK ${formatNumber(claim.amount)}</td>
                    <td style="text-align:right;color:#10b981;">ZK ${formatNumber(claim.paidAmount)}</td>
                    <td style="text-align:right;font-weight:600;">ZK ${formatNumber(claim.balance)}</td>
                    <td style="text-align:center;">
                        <span style="background:${statusColor}20;color:${statusColor};padding:2px 10px;border-radius:10px;font-size:0.7rem;font-weight:600;">
                            ${claim.isSettled ? 'Settled' : (claim.status || 'Pending')}
                        </span>
                    </td>
                </tr>`;
            }).join('');
    
            const totalBalance = pendingClaims.reduce((sum, c) => sum + c.balance, 0);
    
            if (countSpan) {
                countSpan.textContent = `${pendingClaims.length} pending claims | Total: ZK${formatNumber(totalBalance)}`;
            }
    
            const summary = document.getElementById('nhimaSummary');
            if (summary) {
                summary.style.display = data.hasReceivable ? 'block' : 'none';
                document.getElementById('nhimaTotalClaims').textContent = data.claimDetails.length;
                document.getElementById('nhimaTotalAmount').textContent = `ZK${formatNumber(data.totalSales)}`;
                document.getElementById('nhimaTotalPaid').textContent = `ZK${formatNumber(data.totalReceived)}`;
                document.getElementById('nhimaOutstandingBalance').textContent = `ZK${formatNumber(data.receivable)}`;
            }
        }
    
        function renderRetailTable() {
            const data = calculateRetailReceivables();
            const tbody = document.getElementById('retailReceivableTableBody');
            const countSpan = document.getElementById('retailCount');
    
            if (!tbody) return;
    
            if (data.length === 0) {
                tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:30px;color:#94a3b8;">
                    <i class="fa-regular fa-circle-check" style="font-size:1.5rem;display:block;margin-bottom:8px;color:#22c55e;"></i>
                    No retail receivables
                </td></tr>`;
                if (countSpan) countSpan.textContent = '0 customers';
                return;
            }
    
            const totalReceivable = data.reduce((sum, c) => sum + c.receivable, 0);
    
            tbody.innerHTML = data.map(c => {
                const customer = c.customer;
                const badgeClass = customer._subType === 'ONLINE' ? 'client-type-online' : 
                                  customer._subType === 'STAFF' ? 'client-type-staff' : 'client-type-regular';
    
                return `
                <tr>
                    <td>
                        <span class="customer-name-link" onclick="openRetailStatement('${customer._id || customer._customerId}')">
                            ${customer._displayName}
                        </span>
                    </td>
                    <td>${customer._phone || '-'}</td>
                    <td><span class="client-type-badge ${badgeClass}">${customer._subType || 'REGULAR'}</span></td>
                    <td style="text-align:right;font-weight:600;color:${c.receivable > 0 ? '#dc2626' : '#10b981'};">
                        ZK${formatNumber(c.receivable)}
                    </td>
                    <td style="text-align:center;">
                        <button class="btn btn-success btn-sm" onclick="openRetailReceipt('${customer._id || customer._customerId}')">
                            <i class="fa-solid fa-receipt"></i> Receive
                        </button>
                    </td>
                </tr>`;
            }).join('');
    
            if (countSpan) {
                countSpan.textContent = `${data.length} customers | Total: ZK${formatNumber(totalReceivable)}`;
            }
        }
    
        function renderWholesaleTable() {
            const data = calculateWholesaleReceivables();
            const tbody = document.getElementById('wholesaleReceivableTableBody');
            const countSpan = document.getElementById('wholesaleCount');
    
            if (!tbody) return;
    
            if (data.length === 0) {
                tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:30px;color:#94a3b8;">
                    <i class="fa-regular fa-circle-check" style="font-size:1.5rem;display:block;margin-bottom:8px;color:#22c55e;"></i>
                    No wholesale receivables
                </td></tr>`;
                if (countSpan) countSpan.textContent = '0 customers';
                return;
            }
    
            const totalReceivable = data.reduce((sum, c) => sum + c.receivable, 0);
    
            tbody.innerHTML = data.map(c => {
                const customer = c.customer;
                const badgeClass = customer._subType === 'INTERNAL' ? 'client-type-internal' : 'client-type-wholesale';
    
                return `
                <tr>
                    <td>
                        <span class="customer-name-link" onclick="openWholesaleStatement('${customer._id || customer._customerId}')">
                            ${customer._displayName}
                        </span>
                    </td>
                    <td>${customer._phone || '-'}</td>
                    <td><span class="client-type-badge ${badgeClass}">${customer._subType || 'REGULAR'}</span></td>
                    <td style="text-align:right;font-weight:600;color:${c.receivable > 0 ? '#dc2626' : '#10b981'};">
                        ZK${formatNumber(c.receivable)}
                    </td>
                    <td style="text-align:center;">
                        <button class="btn btn-success btn-sm" onclick="openWholesaleReceipt('${customer._id || customer._customerId}')">
                            <i class="fa-solid fa-receipt"></i> Receive
                        </button>
                    </td>
                </tr>`;
            }).join('');
    
            if (countSpan) {
                countSpan.textContent = `${data.length} customers | Total: ZK${formatNumber(totalReceivable)}`;
            }
        }
    
        function renderStats() {
            const nhimaData = calculateNhimaReceivables();
            const retailData = calculateRetailReceivables();
            const wholesaleData = calculateWholesaleReceivables();
    
            const retailTotal = retailData.reduce((sum, c) => sum + c.receivable, 0);
            const wholesaleTotal = wholesaleData.reduce((sum, c) => sum + c.receivable, 0);
            const totalReceivable = Math.max(0, nhimaData.receivable + retailTotal + wholesaleTotal);
    
            const totalReceivableCustomers = document.getElementById('totalReceivableCustomers');
            if (totalReceivableCustomers) totalReceivableCustomers.textContent = `ZK${formatNumber(totalReceivable)}`;
    
            const totalNhimaReceivables = document.getElementById('totalNhimaReceivables');
            if (totalNhimaReceivables) totalNhimaReceivables.textContent = `ZK${formatNumber(nhimaData.receivable)}`;
    
            const totalRetailReceivables = document.getElementById('totalRetailReceivables');
            if (totalRetailReceivables) totalRetailReceivables.textContent = `ZK${formatNumber(retailTotal)}`;
    
            const totalWholesaleReceivables = document.getElementById('totalWholesaleReceivables');
            if (totalWholesaleReceivables) totalWholesaleReceivables.textContent = `ZK${formatNumber(wholesaleTotal)}`;
    
            const today = new Date().toISOString().split('T')[0];
            const todayReceipts = state.receipts.filter(r => r.receipt_date === today);
            const totalReceivedToday = todayReceipts.reduce((sum, r) => sum + (r.amount || 0), 0);
            
            const totalReceivedTodayEl = document.getElementById('totalReceivedToday');
            if (totalReceivedTodayEl) totalReceivedTodayEl.textContent = `ZK${formatNumber(totalReceivedToday)}`;
        }
    
        function renderAllTables() {
            renderNhimaTable();
            renderRetailTable();
            renderWholesaleTable();
            renderStats();
        }

        // ============================================
        // 🔥 ADDED: COLLAPSIBLE RECEIVABLE SECTIONS
        // ============================================
        // NHIMA routinely carries hundreds of claims (689 in the observed
        // data) while Retail and Wholesale usually only have a handful --
        // with all three sections always fully expanded, NHIMA's long
        // table pushed Retail and Wholesale far down the page, forcing a
        // lot of scrolling just to reach them. All three now start
        // COLLAPSED (just the header, with its own live count/total, is
        // shown) and expand on a click of that header; each section is
        // independent and stays short regardless of how large NHIMA's
        // list grows.
        //
        // Implemented purely in JS (no HTML/CSS changes) by moving every
        // element that currently follows a card's header -- the table,
        // and for NHIMA the summary bar too -- into one wrapper div
        // inserted right after the header, so a single display:none/''
        // on that wrapper collapses/expands the whole section without
        // fighting the render functions' OWN display toggling of
        // individual pieces inside it (e.g. #nhimaSummary is separately
        // shown/hidden by renderNhimaTable() depending on whether there's
        // an outstanding balance -- that keeps working unchanged, just
        // nested one level deeper now).
        function makeReceivableSectionCollapsible(tableBodyId) {
            const tbody = document.getElementById(tableBodyId);
            if (!tbody) return;
            const card = tbody.closest('.receivable-list-card');
            const header = card ? card.querySelector('.card-header') : null;
            if (!card || !header) return;

            // Guards against wiring the same header twice if this ever
            // runs more than once against the same DOM -- a fresh page
            // visit re-fetches this module's HTML from scratch, so in
            // practice this always starts fresh (collapsed) on every
            // visit, same as the rest of this page's state.
            if (header.dataset.collapsibleWired === 'true') return;
            header.dataset.collapsibleWired = 'true';

            const wrapper = document.createElement('div');
            wrapper.className = 'receivable-collapsible-body';
            let sibling = header.nextElementSibling;
            while (sibling) {
                const next = sibling.nextElementSibling;
                wrapper.appendChild(sibling);
                sibling = next;
            }
            card.appendChild(wrapper);

            const chevron = document.createElement('i');
            chevron.className = 'fa-solid fa-chevron-down';
            chevron.style.cssText = 'margin-left:10px; font-size:0.75rem; color:#94a3b8; transition: transform 0.15s ease;';
            header.appendChild(chevron);
            header.style.cursor = 'pointer';

            let collapsed = true;
            function apply() {
                wrapper.style.display = collapsed ? 'none' : '';
                chevron.style.transform = collapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
            }
            apply();

            header.addEventListener('click', (e) => {
                // The NHIMA header also holds a "Download CSV" button
                // (injected by renderNhimaTable()) -- clicking that
                // should download the file, not toggle the section.
                if (e.target.closest('button')) return;
                collapsed = !collapsed;
                apply();
            });
        }

        function setupCollapsibleReceivableSections() {
            makeReceivableSectionCollapsible('nhimaReceivableTableBody');
            makeReceivableSectionCollapsible('retailReceivableTableBody');
            makeReceivableSectionCollapsible('wholesaleReceivableTableBody');
        }

        // ============================================
        // NHIMA SELECTION FUNCTIONS
        // ============================================
    
        // 🔥 ADDED: the per-row "Pay Amount" box that appears next to a
        // ticked claim. Defaults to the full outstanding balance (so
        // ticking + processing still pays it in full, same as before)
        // but is editable so a half/partial payment against that one
        // claim can be typed in directly, instead of the claim always
        // being settled for its whole balance.
        function getNhimaAmountInputFor(checkbox) {
            const row = checkbox.closest('tr');
            return row ? row.querySelector('.nhima-claim-amount-input') : null;
        }

        window.onNhimaClaimToggle = function(checkbox) {
            const amountInput = getNhimaAmountInputFor(checkbox);
            if (amountInput) {
                amountInput.style.display = checkbox.checked ? 'inline-block' : 'none';
                if (checkbox.checked) {
                    // reset to the full balance each time it's freshly ticked
                    amountInput.value = (parseFloat(checkbox.dataset.balance) || 0).toFixed(2);
                }
            }
            window.updateNhimaSelection();
        };

        window.onNhimaAmountInput = function(input) {
            const balance = parseFloat(input.dataset.balance) || parseFloat(input.max) || 0;
            let value = parseFloat(input.value);
            if (isNaN(value) || value < 0) value = 0;
            if (value > balance) {
                input.value = balance.toFixed(2);
            }
            window.updateNhimaSelection();
        };

        window.updateNhimaSelection = function() {
            // 🔥 FIX: Prevent updateNhimaSelection from reading hidden Bulk Modal checkboxes
            const modal = document.getElementById('nhimaBulkModal');
            if (!modal || !modal.classList.contains('show')) return;

            const checked = document.querySelectorAll('.nhima-claim-checkbox:checked');
            const summary = document.getElementById('nhimaSelectionSummary');

            if (checked.length === 0) {
                if (summary) summary.style.display = 'none';
                return;
            }

            let totalAmount = 0, totalBalance = 0, totalPayAmount = 0;
            checked.forEach(cb => {
                totalAmount += parseFloat(cb.dataset.amount) || 0;
                totalBalance += parseFloat(cb.dataset.balance) || 0;
                const amountInput = getNhimaAmountInputFor(cb);
                totalPayAmount += amountInput ? (parseFloat(amountInput.value) || 0) : (parseFloat(cb.dataset.balance) || 0);
            });

            document.getElementById('nhimaSelectedCount').textContent = checked.length;
            document.getElementById('nhimaSelectedTotal').textContent = `ZK ${formatNumber(totalAmount)}`;
            // 🔥 CHANGED: reflects what will actually be paid (the sum of
            // the editable Pay Amount boxes), not always the full
            // outstanding balance of everything ticked.
            document.getElementById('nhimaSelectedBalance').textContent = `ZK ${formatNumber(totalPayAmount)}`;
            if (summary) summary.style.display = 'block';
        };

        window.selectAllNhimaClaims = function() {
            document.querySelectorAll('.nhima-claim-checkbox:not(:disabled)').forEach(cb => {
                cb.checked = true;
                const amountInput = getNhimaAmountInputFor(cb);
                if (amountInput) {
                    amountInput.style.display = 'inline-block';
                    amountInput.value = (parseFloat(cb.dataset.balance) || 0).toFixed(2);
                }
            });
            window.updateNhimaSelection();
        };

        window.deselectAllNhimaClaims = function() {
            document.querySelectorAll('.nhima-claim-checkbox').forEach(cb => {
                cb.checked = false;
                const amountInput = getNhimaAmountInputFor(cb);
                if (amountInput) amountInput.style.display = 'none';
            });
            window.updateNhimaSelection();
        };

        window.toggleAllNhimaClaims = function() {
            const selectAll = document.getElementById('selectAllNhima');
            const isChecked = selectAll?.checked || false;
            document.querySelectorAll('.nhima-claim-checkbox:not(:disabled)').forEach(cb => {
                cb.checked = isChecked;
                const amountInput = getNhimaAmountInputFor(cb);
                if (amountInput) {
                    amountInput.style.display = isChecked ? 'inline-block' : 'none';
                    if (isChecked) amountInput.value = (parseFloat(cb.dataset.balance) || 0).toFixed(2);
                }
            });
            window.updateNhimaSelection();
        };
    
        // ============================================
        // PROCESS NHIMA BULK SETTLEMENT
        // ============================================
    
        window.processNhimaBulkSettlement = async function() {
            const checked = document.querySelectorAll('.nhima-claim-checkbox:checked');
            if (checked.length === 0) {
                safeToast('Please select at least one claim to settle', 'error');
                return;
            }
    
            const settlementDate = document.getElementById('nhimaSettlementDate')?.value || new Date().toISOString().split('T')[0];
    
            if (!confirm(`Process ${checked.length} NHIMA claims for settlement? This will create receipts and GL entries.`)) return;

            // 🔥 ADDED: same double-submit guard as saveRetailReceipt() /
            // saveWholesaleReceipt() -- a second click on "Process
            // Selected" right after dismissing the confirm() dialog above
            // (while the first run's loop is still awaiting its writes)
            // could kick off a second, overlapping settlement run over
            // the same selected claims, double-posting each one. Locking
            // the button the moment processing genuinely starts closes
            // that window, same fix already applied to the Expense
            // module's saveExpense().
            const processNhimaBulkBtn = document.getElementById('processNhimaBulkBtn');
            if (processNhimaBulkBtn) {
                if (processNhimaBulkBtn.disabled) {
                    // Already processing -- ignore this extra click/press entirely.
                    return;
                }
                processNhimaBulkBtn.disabled = true;
                processNhimaBulkBtn.dataset.originalHtml = processNhimaBulkBtn.innerHTML;
                processNhimaBulkBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing...';
            }

            try {

            let successCount = 0, failCount = 0;
            let errors = [];

            for (const cb of checked) {
                try {
                    const claimId = cb.dataset.claimId;
                    const claimNumber = cb.dataset.claimNumber;
                    const balance = parseFloat(cb.dataset.balance) || 0;
                    const customerName = cb.dataset.customer || 'Unknown';
                    const nhimaNumber = cb.dataset.nhima || 'N/A';
                    // 🔥 ADDED: the aggregate pre-Sept-2026 opening-balance
                    // line (see calculateNhimaReceivables()) has no real
                    // sale/claim behind it, so it's settled through the
                    // branches below that skip customer lookup/creation and
                    // the `sales` status update entirely -- it only records
                    // a payment (customer_receipts + customer_receipt_invoices,
                    // tagged with NHIMA_OPENING_BALANCE_REFERENCE) and posts
                    // the same Dr Cash/Bank Cr 1200 GL entry as any other
                    // NHIMA settlement.
                    const isOpeningBalance = cb.dataset.isOpening === '1';

                    if (balance <= 0) continue;

                    // 🔥 FIX: this used to always settle the claim for its
                    // FULL outstanding balance, with no way to record a
                    // half/partial payment against a single selected
                    // claim. Now reads the editable "Pay Amount" box next
                    // to each ticked claim -- defaults to the full balance
                    // (unchanged behavior if left as-is) but can be typed
                    // down to any smaller amount.
                    const amountRow = cb.closest('tr');
                    const amountInput = amountRow ? amountRow.querySelector('.nhima-claim-amount-input') : null;
                    let payAmount = amountInput ? parseFloat(amountInput.value) : balance;
                    if (isNaN(payAmount) || payAmount <= 0) {
                        errors.push(`Claim ${claimNumber}: Enter a valid pay amount greater than 0`);
                        failCount++;
                        continue;
                    }
                    if (payAmount > balance) payAmount = balance;
    
                    let customerId = null;

                    if (!isOpeningBalance) {
                        if (nhimaNumber && nhimaNumber !== 'N/A') {
                            const { data: existingCustomer, error: findError } = await supabaseClient
                                .from('customers')
                                .select('id, full_name, phone')
                                .eq('nhima_number', nhimaNumber)
                                .maybeSingle();

                            if (!findError && existingCustomer) customerId = existingCustomer.id;
                        }

                        if (!customerId) {
                            const { data: saleData, error: saleError } = await supabaseClient
                                .from('sales')
                                .select('customer_data, customer_id')
                                .eq('id', claimId)
                                .maybeSingle();

                            if (!saleError && saleData) {
                                if (saleData.customer_id) {
                                    customerId = saleData.customer_id;
                                } else {
                                    const phone = saleData.customer_data?.phone;
                                    if (phone) {
                                        const { data: phoneCustomer } = await supabaseClient
                                            .from('customers')
                                            .select('id')
                                            .eq('phone', phone)
                                            .maybeSingle();
                                        if (phoneCustomer) customerId = phoneCustomer.id;
                                    }
                                }
                            }
                        }

                        if (!customerId) {
                            const phone = `NHIMA-${nhimaNumber}`;
                            const { data: newCustomer, error: createError } = await supabaseClient
                                .from('customers')
                                .insert([{
                                    full_name: customerName || 'NHIMA Customer',
                                    phone: phone,
                                    customer_type: 'NHIMA',
                                    nhima_number: nhimaNumber !== 'N/A' ? nhimaNumber : null,
                                    created_at: new Date().toISOString()
                                }])
                                .select();

                            if (createError || !newCustomer || newCustomer.length === 0) {
                                errors.push(`Claim ${claimNumber}: Failed to create customer`);
                                failCount++;
                                continue;
                            }
                            customerId = newCustomer[0].id;
                        }
                    }

                    const receiptNumber = `NHIMA-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                    
                    const receiptData = {
                        receipt_number: receiptNumber,
                        receipt_date: settlementDate,
                        amount: payAmount,
                        payment_method: 'Bank Transfer',
                        status: 'Received',
                        customer_type: 'NHIMA',
                        customer_id: customerId,
                        notes: isOpeningBalance
                            ? `NHIMA Opening Balance Settlement (pre-Sept 2026 backlog)${payAmount < balance ? ' (Partial)' : ''}`
                            : `NHIMA Settlement - ${claimNumber} - ${customerName}${payAmount < balance ? ' (Partial)' : ''}`,
                        nhima_claim_number: isOpeningBalance ? NHIMA_OPENING_BALANCE_REFERENCE : claimNumber
                    };
                    if (!isOpeningBalance && nhimaNumber && nhimaNumber !== 'N/A') receiptData.nhima_number = nhimaNumber;

                    const { data: receipt, error: receiptError } = await supabaseClient
                        .from('customer_receipts')
                        .insert([receiptData])
                        .select();

                    if (receiptError || !receipt || receipt.length === 0) {
                        errors.push(`Claim ${claimNumber}: ${receiptError?.message || 'No receipt returned'}`);
                        failCount++;
                        continue;
                    }

                    const receiptId = receipt[0].id;

                    const linkData = {
                        receipt_id: receiptId,
                        // 🔥 the opening-balance line has no real sale --
                        // sale_id stays null and is_opening_balance flags it,
                        // the same convention already used for Retail/
                        // Wholesale opening-balance payments elsewhere on
                        // this page.
                        sale_id: isOpeningBalance ? null : claimId,
                        amount_paid: payAmount,
                        payment_date: settlementDate,
                        payment_method: 'Bank Transfer',
                        status: payAmount >= balance ? 'paid' : 'partial',
                        customer_id: customerId,
                        nhima_claim_number: isOpeningBalance ? NHIMA_OPENING_BALANCE_REFERENCE : claimNumber,
                        is_opening_balance: isOpeningBalance
                    };
                    if (!isOpeningBalance && nhimaNumber && nhimaNumber !== 'N/A') linkData.nhima_number = nhimaNumber;

                    const { error: linkError } = await supabaseClient
                        .from('customer_receipt_invoices')
                        .insert([linkData]);

                    if (linkError) {
                        errors.push(`Claim ${claimNumber}: ${linkError.message}`);
                        await supabaseClient.from('customer_receipts').delete().eq('id', receiptId);
                        failCount++;
                        continue;
                    }

                    // 🔥 FIX: only mark the claim fully 'Paid' when the
                    // pay amount actually covers the whole balance -- a
                    // partial payment leaves it as 'Partial' so it still
                    // shows up here with its remaining balance next time,
                    // matching the same convention used by the CSV bulk
                    // settlement path above. The opening-balance line has
                    // no `sales` row to update at all -- its own remaining
                    // balance is recomputed straight from
                    // customer_receipt_invoices in calculateNhimaReceivables().
                    if (!isOpeningBalance) {
                        await supabaseClient.from('sales').update({ status: payAmount >= balance ? 'Paid' : 'Partial' }).eq('id', claimId);
                    }
                    await createReceiptGLEntry({
                        receipt_number: receiptNumber,
                        receipt_date: settlementDate,
                        amount: payAmount,
                        payment_method: 'Bank Transfer',
                        customer_type: 'NHIMA'
                    });
    
                    successCount++;
    
                } catch (error) {
                    errors.push(`Claim ${cb.dataset.claimNumber}: ${error.message}`);
                    failCount++;
                }
            }
    
            let message = `NHIMA Settlement: ${successCount} processed, ${failCount} failed`;
            if (errors.length > 0) {
                message += `\n\nErrors:\n${errors.slice(0, 5).join('\n')}`;
                if (errors.length > 5) message += `\n... and ${errors.length - 5} more errors`;
            }
            safeToast(message, failCount > 0 ? 'warning' : 'success');
            
            const modal = document.getElementById('nhimaBulkModal');
            if (modal) modal.classList.remove('show');

            await refreshReceivableList();

            } finally {
                // 🔥 ADDED: guaranteed to run whether processing succeeded,
                // partially failed, or threw -- the button is never left
                // stuck disabled or stuck showing "Processing...".
                if (processNhimaBulkBtn) {
                    processNhimaBulkBtn.disabled = false;
                    if (processNhimaBulkBtn.dataset.originalHtml) {
                        processNhimaBulkBtn.innerHTML = processNhimaBulkBtn.dataset.originalHtml;
                        delete processNhimaBulkBtn.dataset.originalHtml;
                    }
                }
            }
        };

        // ============================================
        // OPEN NHIMA BULK MODAL
        // ============================================
    
        window.openNhimaBulkModal = function() {
            const data = calculateNhimaReceivables();
            if (!data.hasReceivable) {
                safeToast('No NHIMA Bulk claims to display', 'error');
                return;
            }
    
            const modal = document.getElementById('nhimaBulkModal');
            if (!modal) return;
    
            const dateInput = document.getElementById('nhimaSettlementDate');
            if (dateInput && !dateInput.value) dateInput.value = new Date().toISOString().split('T')[0];
    
            document.getElementById('nhimaBulkModalTitle').textContent = `NHIMA Bulk Claims (${data.claimDetails.length} Claims)`;
    
            const totalBalance = data.claimDetails.reduce((sum, c) => sum + c.balance, 0);
    
            let html = `
                <div style="margin-bottom:15px;display:grid;grid-template-columns:repeat(4,1fr);gap:12px;">
                    <div style="padding:12px;background:#f8fafc;border-radius:6px;text-align:center;">
                        <span style="font-size:0.7rem;color:#64748b;">Total Claims</span>
                        <p style="font-weight:700;margin:0;font-size:1.1rem;">${data.claimDetails.length}</p>
                    </div>
                    <div style="padding:12px;background:#f8fafc;border-radius:6px;text-align:center;">
                        <span style="font-size:0.7rem;color:#64748b;">Total Amount</span>
                        <p style="font-weight:700;margin:0;font-size:1.1rem;">ZK ${formatNumber(data.totalSales)}</p>
                    </div>
                    <div style="padding:12px;background:#dcfce7;border-radius:6px;text-align:center;">
                        <span style="font-size:0.7rem;color:#64748b;">Total Paid</span>
                        <p style="font-weight:700;margin:0;font-size:1.1rem;color:#10b981;">ZK ${formatNumber(data.totalReceived)}</p>
                    </div>
                    <div style="padding:12px;background:#fef2f2;border-radius:6px;text-align:center;">
                        <span style="font-size:0.7rem;color:#64748b;">Outstanding</span>
                        <p style="font-weight:700;margin:0;font-size:1.1rem;color:${totalBalance > 0 ? '#dc2626' : '#10b981'};">ZK ${formatNumber(totalBalance)}</p>
                    </div>
                </div>
    
                <div style="margin-bottom:15px;display:flex;gap:10px;flex-wrap:wrap;">
                    <button class="btn btn-sm btn-success" onclick="selectAllNhimaClaims()" style="background:#10b981;color:white;border:none;padding:6px 12px;border-radius:4px;cursor:pointer;">
                        <i class="fa-solid fa-check-double"></i> Select All
                    </button>
                    <button class="btn btn-sm btn-outline" onclick="deselectAllNhimaClaims()" style="background:transparent;color:#475569;border:1px solid #cbd5e1;padding:6px 12px;border-radius:4px;cursor:pointer;">
                        <i class="fa-solid fa-square"></i> Deselect All
                    </button>
                    <button class="btn btn-sm btn-primary" onclick="processNhimaBulkSettlement()" style="background:#2563eb;color:white;border:none;padding:6px 12px;border-radius:4px;cursor:pointer;">
                        <i class="fa-solid fa-file-invoice"></i> Process Selected
                    </button>
                    <button class="btn btn-sm btn-success" onclick="exportNhimaClaims()" style="background:#059669;color:white;border:none;padding:6px 12px;border-radius:4px;cursor:pointer;">
                        <i class="fa-solid fa-file-export"></i> Export Report
                    </button>
                    <button class="btn btn-sm btn-outline" onclick="openNhimaSettlementModal()" style="background:transparent;color:#8b5cf6;border:1px solid #8b5cf6;padding:6px 12px;border-radius:4px;cursor:pointer;">
                        <i class="fa-solid fa-upload"></i> CSV Upload
                    </button>
                </div>
    
                <div style="max-height:400px;overflow-y:auto;border:1px solid #e8edf3;border-radius:6px;">
                    <table style="width:100%;border-collapse:collapse;font-size:0.85rem;">
                        <thead style="background:#f8fafc;position:sticky;top:0;z-index:10;">
                            <tr>
                                <th style="width:30px;padding:8px 12px;"><input type="checkbox" id="selectAllNhima" onchange="toggleAllNhimaClaims()"></th>
                                <th style="padding:8px 12px;text-align:left;">Claim #</th>
                                <th style="padding:8px 12px;text-align:left;">Customer</th>
                                <th style="padding:8px 12px;text-align:left;">NHIMA #</th>
                                <th style="padding:8px 12px;text-align:right;">Amount</th>
                                <th style="padding:8px 12px;text-align:right;">Paid</th>
                                <th style="padding:8px 12px;text-align:right;">Balance</th>
                                <th style="padding:8px 12px;text-align:right;">Pay Amount</th>
                                <th style="padding:8px 12px;text-align:center;">Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${data.claimDetails.map((claim, index) => {
                                const statusColor = claim.isSettled ? '#10b981' : '#f59e0b';
                                // 🔥 ADDED: the aggregate pre-Sept-2026 opening-balance line
                                // (see calculateNhimaReceivables()) has no real sale_id
                                // (claim.saleId is null) -- flag it via data-is-opening rather
                                // than relying on the (null) claim-id string, and highlight the
                                // row so it doesn't get mistaken for a normal itemized claim.
                                const rowBg = claim.isOpeningBalance ? 'background:#fef9e7;' : '';
                                return `
                                <tr style="border-bottom:1px solid #f1f5f9;${rowBg}${claim.isSettled ? 'opacity:0.6;' : ''}">
                                    <td style="padding:8px 12px;text-align:center;">
                                        <input type="checkbox" class="nhima-claim-checkbox"
                                            data-index="${index}"
                                            data-claim-id="${claim.saleId || ''}"
                                            data-is-opening="${claim.isOpeningBalance ? '1' : '0'}"
                                            data-claim-number="${claim.claimNumber}"
                                            data-amount="${claim.amount || 0}"
                                            data-balance="${claim.balance || 0}"
                                            data-customer="${claim.customerName}"
                                            data-nhima="${claim.nhimaNumber}"
                                            ${claim.isSettled ? 'disabled' : ''}
                                            onchange="onNhimaClaimToggle(this)">
                                    </td>
                                    <td style="padding:8px 12px;font-weight:500;">${claim.claimNumber}${claim.isOpeningBalance ? ' <span style="font-size:0.7rem;color:#b45309;">(aggregate, not an itemized claim)</span>' : ''}</td>
                                    <td style="padding:8px 12px;">${claim.customerName}</td>
                                    <td style="padding:8px 12px;font-family:monospace;font-size:0.8rem;">${claim.nhimaNumber}</td>
                                    <td style="padding:8px 12px;text-align:right;">ZK ${formatNumber(claim.amount)}</td>
                                    <td style="padding:8px 12px;text-align:right;color:#10b981;">ZK ${formatNumber(claim.paidAmount)}</td>
                                    <td style="padding:8px 12px;text-align:right;font-weight:600;color:${claim.balance > 0 ? '#dc2626' : '#10b981'};">ZK ${formatNumber(claim.balance)}</td>
                                    <td style="padding:8px 12px;text-align:right;">
                                        <!-- 🔥 ADDED: appears (and defaults to the full balance)
                                             the moment this claim is ticked -- edit it down to
                                             record a half/partial payment against just this
                                             claim instead of always settling it in full. -->
                                        <input type="number" class="nhima-claim-amount-input"
                                            data-index="${index}"
                                            data-balance="${claim.balance || 0}"
                                            min="0.01" max="${claim.balance || 0}" step="0.01"
                                            value="${(claim.balance || 0).toFixed(2)}"
                                            placeholder="Amount"
                                            style="width:100px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;text-align:right;display:none;"
                                            oninput="onNhimaAmountInput(this)">
                                    </td>
                                    <td style="padding:8px 12px;text-align:center;">
                                        <span style="background:${statusColor}20;color:${statusColor};padding:2px 10px;border-radius:10px;font-size:0.7rem;font-weight:600;">${claim.isSettled ? 'Settled' : 'Pending'}</span>
                                    </td>
                                </tr>`;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
                <div id="nhimaSelectionSummary" style="margin-top:10px;padding:10px;background:#f8fafc;border-radius:6px;display:none;">
                    <div style="display:flex;gap:20px;flex-wrap:wrap;">
                        <span>Selected: <strong id="nhimaSelectedCount">0</strong> claims</span>
                        <span>Total Amount: <strong id="nhimaSelectedTotal">ZK 0.00</strong></span>
                        <span>Amount to Pay: <strong id="nhimaSelectedBalance">ZK 0.00</strong></span>
                    </div>
                </div>
                <div style="margin-top:15px;padding:12px;background:#f0fdf4;border-radius:6px;border-left:4px solid #10b981;">
                    <p style="margin:0;font-size:0.85rem;color:#15803d;">
                        <i class="fa-solid fa-info-circle"></i>
                        <strong>Payment Method:</strong> NHIMA settlements are always processed via <strong>Bank Transfer (ZMW)</strong>
                    </p>
                </div>
            `;
    
            document.getElementById('nhimaBulkModalBody').innerHTML = html;
            modal.classList.add('show');
            window.updateNhimaSelection();
        };
    
        // ============================================
        // EXPORT NHIMA CLAIMS
        // ============================================
    
        window.exportNhimaClaims = function() {
            const data = calculateNhimaReceivables();
            if (!data.hasReceivable || data.claimDetails.length === 0) {
                safeToast('No NHIMA claims to export', 'error');
                return;
            }
    
            let csv = 'Claim Number,NHIMA Number,Customer,Date,Amount,Paid,Balance,Status\n';
            data.claimDetails.forEach(c => {
                const dateStr = c.date ? new Date(c.date).toISOString().split('T')[0] : '';
                csv += `"${c.claimNumber}","${c.nhimaNumber}","${c.customerName}","${dateStr}",${c.amount || 0},${c.paidAmount || 0},${c.balance || 0},${c.isSettled ? 'Settled' : 'Pending'}\n`;
            });
    
            const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `NHIMA_Claims_${new Date().toISOString().split('T')[0]}.csv`;
            a.click();
            URL.revokeObjectURL(url);
            safeToast('NHIMA Claims exported successfully!', 'success');
        };
    
        // ============================================
        // SIMPLIFIED RECEIPT FUNCTIONS - RETAIL
        // ============================================
    
        // ============================================
        // 🔥 ADDED: WHATSAPP CUSTOMER NOTIFICATION (Receipt confirmation)
        // ============================================
        // Sends the customer a WhatsApp confirmation the moment their
        // payment is recorded here (Retail or Wholesale receivables),
        // mirroring the same pattern used for the supplier PO-approval
        // notice in the Purchase module. Calls the already-deployed
        // send-whatsapp-message Edge Function using whichever phone
        // number is saved on the customer's record.
        //
        // IMPORTANT -- this does not actually send anything yet, for the
        // same reason as the Purchase module's version: WhatsApp Cloud
        // API requires (1) the pharmacy's WhatsApp Business phone number
        // to be verified in Meta Business Manager and (2) the message
        // template below to be submitted to and APPROVED by Meta before
        // it can be used -- a business can't just send free-form
        // WhatsApp messages. WHATSAPP_TEMPLATES.RECEIPT_CONFIRMED is a
        // PLACEHOLDER name -- once a real template is approved in Meta,
        // update this name (and the order/count of parameters below, if
        // the approved template's variables differ) to match exactly.
        // Until then, every call here fails harmlessly -- logged to the
        // console only, never blocking the receipt save itself
        // (fire-and-forget, not awaited).
        const WHATSAPP_TEMPLATES = {
            RECEIPT_CONFIRMED: 'receipt_confirmed_customer_notice'
        };

        async function notifyCustomerWhatsApp(phone, templateName, bodyParams) {
            if (!phone) {
                console.log('WhatsApp: this customer has no phone number on file -- skipping notification.');
                return;
            }
            try {
                const { data, error } = await supabaseClient.functions.invoke('send-whatsapp-message', {
                    body: {
                        to: phone,
                        template_name: templateName,
                        components: [{
                            type: 'body',
                            parameters: bodyParams.map(p => ({ type: 'text', text: String(p) }))
                        }]
                    }
                });
                if (error) {
                    console.warn(`WhatsApp notification (${templateName}) did not send -- expected until the WhatsApp number is verified and this template is approved in Meta:`, error);
                    return;
                }
                console.log(`✅ WhatsApp notification sent (${templateName}):`, data);
            } catch (err) {
                console.warn(`WhatsApp notification (${templateName}) failed:`, err);
            }
        }

        window.openRetailReceipt = function(customerId) {
            const modal = document.getElementById('retailReceiptModal');
            if (!modal) return;
    
            document.getElementById('retailReceiptDate').value = new Date().toISOString().split('T')[0];
            document.getElementById('retailReceiptAmount').value = '';
            document.getElementById('retailReceiptMethod').value = 'Cash';
            document.getElementById('retailReceiptReference').value = '';
            document.getElementById('retailReceiptNotes').value = '';
            document.getElementById('retailCustomerInfo').style.display = 'none';
            document.getElementById('retailReceiptCustomerId').value = '';
    
            const customerData = calculateRetailReceivables().find(c => 
                c.customer._id === customerId || c.customer._customerId === customerId
            );
    
            if (!customerData) {
                safeToast('Customer not found', 'error');
                return;
            }
    
            state.currentRetailCustomerId = customerId;
            document.getElementById('retailCustomerName').textContent = customerData.customer._displayName;
            document.getElementById('retailCustomerPhone').textContent = customerData.customer._phone || '-';
            document.getElementById('retailCustomerType').textContent = customerData.customer._subType || 'REGULAR';
            document.getElementById('retailCustomerReceivable').textContent = `ZK${formatNumber(customerData.receivable)}`;
            document.getElementById('retailReceiptMaxAmount').textContent = `ZK${formatNumber(customerData.receivable)}`;
            document.getElementById('retailCustomerInfo').style.display = 'block';
            // 🔥 ADDED: populate the "Invoice / Balance" dropdown for this
            // customer so staff pick exactly what they're being paid for.
            populateReceiptInvoiceSelect('retail', customerData, 'customer_id');

            modal.classList.add('show');
        };
    
        // ============================================
        // SIMPLIFIED RECEIPT FUNCTIONS - WHOLESALE
        // ============================================
    
        window.openWholesaleReceipt = function(customerId) {
            const modal = document.getElementById('wholesaleReceiptModal');
            if (!modal) return;
    
            document.getElementById('wholesaleReceiptDate').value = new Date().toISOString().split('T')[0];
            document.getElementById('wholesaleReceiptAmount').value = '';
            document.getElementById('wholesaleReceiptMethod').value = 'Cash';
            document.getElementById('wholesaleReceiptReference').value = '';
            document.getElementById('wholesaleReceiptNotes').value = '';
            document.getElementById('wholesaleCustomerInfo').style.display = 'none';
            document.getElementById('wholesaleReceiptCustomerId').value = '';
    
            const customerData = calculateWholesaleReceivables().find(c => 
                c.customer._id === customerId || c.customer._customerId === customerId
            );
    
            if (!customerData) {
                safeToast('Customer not found', 'error');
                return;
            }
    
            state.currentWholesaleCustomerId = customerId;
            document.getElementById('wholesaleCustomerName').textContent = customerData.customer._displayName;
            document.getElementById('wholesaleCustomerPhone').textContent = customerData.customer._phone || '-';
            document.getElementById('wholesaleCustomerType').textContent = customerData.customer._subType || 'REGULAR';
            document.getElementById('wholesaleCustomerReceivable').textContent = `ZK${formatNumber(customerData.receivable)}`;
            document.getElementById('wholesaleReceiptMaxAmount').textContent = `ZK${formatNumber(customerData.receivable)}`;
            document.getElementById('wholesaleCustomerInfo').style.display = 'block';
            // 🔥 ADDED: populate the "Invoice / Balance" dropdown for this
            // customer so staff pick exactly what they're being paid for.
            populateReceiptInvoiceSelect('wholesale', customerData, 'wholesale_customer_id');

            modal.classList.add('show');
        };
    
        // ============================================
        // SAVE RETAIL RECEIPT
        // ============================================
    
        window.saveRetailReceipt = async function() {
            const customerId = document.getElementById('retailReceiptCustomerId').value || state.currentRetailCustomerId;
            const receiptDate = document.getElementById('retailReceiptDate').value;
            const amount = parseFloat(document.getElementById('retailReceiptAmount').value);
            const method = document.getElementById('retailReceiptMethod').value;
            const reference = document.getElementById('retailReceiptReference').value.trim();
            const notes = document.getElementById('retailReceiptNotes').value.trim();
            // 🔥 ADDED: which invoice/balance this payment is actually for --
            // 'all' keeps the old auto-apply-oldest-first behaviour, a
            // specific key pays exactly (and only) that one item.
            const invoiceSelectValue = document.getElementById('retailReceiptInvoice').value;

            if (!customerId || !receiptDate || !amount || amount <= 0) {
                safeToast('Please fill in all required fields', 'error');
                return;
            }

            if (!invoiceSelectValue) {
                safeToast('Please select an invoice or balance for this payment.', 'error');
                return;
            }

            const customerData = calculateRetailReceivables().find(c =>
                c.customer._id === customerId || c.customer._customerId === customerId
            );

            if (!customerData) {
                safeToast('Customer not found', 'error');
                return;
            }

            if (amount > customerData.receivable) {
                safeToast(`Amount exceeds receivable (ZK${formatNumber(customerData.receivable)})`, 'error');
                return;
            }

            // 🔥 ADDED: when a specific invoice/balance (not "all") is
            // selected, the amount can't exceed THAT item's own remaining
            // balance -- being under the customer's total receivable isn't
            // enough on its own (e.g. paying ZK9,000 "against" a ZK1,300
            // invoice would silently spill onto other invoices under the
            // old FIFO-only logic, which is exactly the behaviour this
            // dropdown exists to replace with an explicit choice).
            let selectedItem = null;
            if (invoiceSelectValue !== 'all') {
                selectedItem = (state.currentReceiptInvoiceItems.retail || []).find(it => it.key === invoiceSelectValue);
                if (!selectedItem) {
                    safeToast('Selected invoice is no longer available -- please reopen this receipt.', 'error');
                    return;
                }
                if (amount > selectedItem.remaining + 0.01) {
                    safeToast(`Amount exceeds this invoice's remaining balance (ZK${formatNumber(selectedItem.remaining)})`, 'error');
                    return;
                }
            }

            // 🔥 ADDED: this had no double-submit guard at all -- a double
            // click/press on "Record Receipt" fired saveRetailReceipt()
            // twice before the first call's customer_receipts insert even
            // came back, each generating its OWN random receipt number and
            // posting its OWN full GL entry, so one click could silently
            // record (and post) the same payment twice -- exactly what
            // happened for NIPPON HEALTH & BEAUTY CLINIC's payment on the
            // Wholesale side today (RCT-2026-4821 / RCT-2026-9086, same
            // ZK30,233.54, four seconds apart -- the duplicate has been
            // reversed). Locking the button the moment a save genuinely
            // starts closes that window, same fix already applied to the
            // Expense module's saveExpense(). Also swaps the button's
            // label to a spinner + "Saving..." so there's an obvious,
            // impossible-to-miss signal the save is in progress.
            const saveRetailReceiptBtn = document.getElementById('saveRetailReceiptBtn');
            if (saveRetailReceiptBtn) {
                if (saveRetailReceiptBtn.disabled) {
                    // Already saving -- ignore this extra click/press entirely.
                    return;
                }
                saveRetailReceiptBtn.disabled = true;
                saveRetailReceiptBtn.dataset.originalHtml = saveRetailReceiptBtn.innerHTML;
                saveRetailReceiptBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
            }

            try {
                const receiptNumber = `RCT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                const cust = customerData.customer;

                let validCustomerId = cust._customerId;

                if (!validCustomerId && cust._phone) {
                    const { data: foundCustomer, error: findError } = await supabaseClient
                        .from('customers')
                        .select('id, full_name, phone')
                        .eq('phone', cust._phone)
                        .maybeSingle();
                    if (!findError && foundCustomer) validCustomerId = foundCustomer.id;
                }

                if (!validCustomerId && cust._displayName) {
                    const { data: foundCustomer, error: findError } = await supabaseClient
                        .from('customers')
                        .select('id, full_name, phone')
                        .eq('full_name', cust._displayName)
                        .maybeSingle();
                    if (!findError && foundCustomer) validCustomerId = foundCustomer.id;
                }
                
                if (!validCustomerId) {
                    const phone = cust._phone || `CUST-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
                    const { data: newCustomer, error: createError } = await supabaseClient
                        .from('customers')
                        .insert([{
                            full_name: cust._displayName || 'Unknown Customer',
                            phone: phone,
                            address: cust._address || '',
                            customer_type: cust._subType || 'REGULAR',
                            created_at: new Date().toISOString(),
                            updated_at: new Date().toISOString()
                        }])
                        .select();
                    
                    if (createError || !newCustomer || newCustomer.length === 0) {
                        throw new Error('Failed to create customer record.');
                    }
                    validCustomerId = newCustomer[0].id;
                }
    
                const receiptData = {
                    receipt_number: receiptNumber,
                    receipt_date: receiptDate,
                    amount: amount,
                    payment_method: method,
                    reference_number: reference || null,
                    notes: notes || null,
                    status: 'Received',
                    customer_id: validCustomerId,
                    customer_type: cust._subType || 'REGULAR'
                };
    
                const { data: receipt, error: receiptError } = await supabaseClient
                    .from('customer_receipts')
                    .insert([receiptData])
                    .select();
    
                if (receiptError) throw receiptError;
    
                const receiptId = receipt[0].id;
                const receiptInvoices = [];
                let remainingAmount = amount;

                // 🔥 CHANGED: a specific invoice/balance selection records
                // ONE receipt-invoice link against exactly that item
                // (capped to its own remaining balance, validated above) --
                // no spilling onto other invoices. "Entire Outstanding
                // Balance" falls through to the original oldest-first
                // auto-apply loop, unchanged.
                if (selectedItem && !selectedItem.isOpening) {
                    const amountToPay = Math.min(selectedItem.remaining, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            sale_id: selectedItem.saleId,
                            customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= selectedItem.remaining ? 'paid' : 'partial',
                            is_opening_balance: false
                        });
                        remainingAmount -= amountToPay;
                    }
                } else if (selectedItem && selectedItem.isOpening) {
                    const amountToPay = Math.min(selectedItem.remaining, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= selectedItem.remaining ? 'paid' : 'partial',
                            is_opening_balance: true
                        });
                        remainingAmount -= amountToPay;
                    }
                } else {

                const outstandingInvoices = customerData.sales
                    .filter(sale => {
                        const paid = state.customerReceiptInvoices
                            .filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance)
                            .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                        return (sale.grand_total || 0) - paid > 0.01;
                    })
                    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

                for (const sale of outstandingInvoices) {
                    if (remainingAmount <= 0) break;
                    const paid = state.customerReceiptInvoices
                        .filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance)
                        .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                    const remaining = (sale.grand_total || 0) - paid;
                    const amountToPay = Math.min(remaining, remainingAmount);

                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            sale_id: sale.id,
                            customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= remaining ? 'paid' : 'partial',
                            is_opening_balance: false
                        });
                        remainingAmount -= amountToPay;
                    }
                }

                if (remainingAmount > 0 && customerData.opening_balance_zmw > 0) {
                    const paidOpening = state.customerReceiptInvoices
                        .filter(ri => ri.customer_id === validCustomerId && ri.is_opening_balance === true)
                        .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                    const remainingOpening = customerData.opening_balance_zmw - paidOpening;
                    const amountToPay = Math.min(remainingOpening, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= remainingOpening ? 'paid' : 'partial',
                            is_opening_balance: true
                        });
                        remainingAmount -= amountToPay;
                    }
                }

                } // 🔥 ADDED: closes the "else" (== 'all') branch opened above

                if (receiptInvoices.length > 0) {
                    const { error: riError } = await supabaseClient
                        .from('customer_receipt_invoices')
                        .insert(receiptInvoices);
                    if (riError) {
                        await supabaseClient.from('customer_receipts').delete().eq('id', receiptId);
                        throw riError;
                    }
                }

                await createReceiptGLEntry({
                    receipt_number: receiptNumber,
                    receipt_date: receiptDate,
                    amount: amount,
                    payment_method: method,
                    customer_type: cust._subType || 'REGULAR'
                });

                state.currentReceiptData = { customer: cust, amount, receiptNumber, paymentMethod: method, reference, notes };

                // 🔥 ADDED: notify the customer on WhatsApp that their
                // payment was received -- see notifyCustomerWhatsApp()'s
                // comment above for why this won't actually send anything
                // until WhatsApp is fully set up. Fire-and-forget, never
                // blocks the receipt save itself.
                notifyCustomerWhatsApp(
                    cust._phone,
                    WHATSAPP_TEMPLATES.RECEIPT_CONFIRMED,
                    [
                        cust._displayName || 'Customer',
                        receiptNumber,
                        `ZK${formatNumber(amount)}`,
                        `ZK${formatNumber(Math.max(0, customerData.receivable - amount))}`
                    ]
                );

                safeToast(`Receipt recorded! ZK${formatNumber(amount)} received`, 'success');
                document.getElementById('retailReceiptModal').classList.remove('show');
    
                setTimeout(() => {
                    document.getElementById('printReceiptModal')?.classList.add('show');
                }, 500);
    
                await refreshReceivableList();

            } catch (error) {
                console.error('Error saving receipt:', error);
                safeToast('Error saving receipt: ' + error.message, 'error');
            } finally {
                // 🔥 ADDED: guaranteed to run whether the save succeeded or
                // failed -- the button is never left stuck disabled or
                // stuck showing "Saving...".
                if (saveRetailReceiptBtn) {
                    saveRetailReceiptBtn.disabled = false;
                    if (saveRetailReceiptBtn.dataset.originalHtml) {
                        saveRetailReceiptBtn.innerHTML = saveRetailReceiptBtn.dataset.originalHtml;
                        delete saveRetailReceiptBtn.dataset.originalHtml;
                    }
                }
            }
        };

        // ============================================
        // SAVE WHOLESALE RECEIPT
        // ============================================

        window.saveWholesaleReceipt = async function() {
            const customerId = document.getElementById('wholesaleReceiptCustomerId').value || state.currentWholesaleCustomerId;
            const receiptDate = document.getElementById('wholesaleReceiptDate').value;
            const amount = parseFloat(document.getElementById('wholesaleReceiptAmount').value);
            const method = document.getElementById('wholesaleReceiptMethod').value;
            const reference = document.getElementById('wholesaleReceiptReference').value.trim();
            const notes = document.getElementById('wholesaleReceiptNotes').value.trim();
            // 🔥 ADDED: which invoice/balance this payment is actually for --
            // 'all' keeps the old auto-apply-oldest-first behaviour, a
            // specific key pays exactly (and only) that one item.
            const invoiceSelectValue = document.getElementById('wholesaleReceiptInvoice').value;

            if (!customerId || !receiptDate || !amount || amount <= 0) {
                safeToast('Please fill in all required fields', 'error');
                return;
            }

            if (!invoiceSelectValue) {
                safeToast('Please select an invoice or balance for this payment.', 'error');
                return;
            }

            const customerData = calculateWholesaleReceivables().find(c =>
                c.customer._id === customerId || c.customer._customerId === customerId
            );

            if (!customerData) {
                safeToast('Customer not found', 'error');
                return;
            }

            if (amount > customerData.receivable) {
                safeToast(`Amount exceeds receivable (ZK${formatNumber(customerData.receivable)})`, 'error');
                return;
            }

            // 🔥 ADDED: same "can't exceed THIS item's own remaining
            // balance" guard as saveRetailReceipt() above.
            let selectedItem = null;
            if (invoiceSelectValue !== 'all') {
                selectedItem = (state.currentReceiptInvoiceItems.wholesale || []).find(it => it.key === invoiceSelectValue);
                if (!selectedItem) {
                    safeToast('Selected invoice is no longer available -- please reopen this receipt.', 'error');
                    return;
                }
                if (amount > selectedItem.remaining + 0.01) {
                    safeToast(`Amount exceeds this invoice's remaining balance (ZK${formatNumber(selectedItem.remaining)})`, 'error');
                    return;
                }
            }

            // 🔥 ADDED: same double-submit guard as saveRetailReceipt()
            // above -- see its comment for the exact duplicate this
            // closes (this is literally the function that produced it,
            // for NIPPON HEALTH & BEAUTY CLINIC's ZK30,233.54 payment
            // today, since reversed).
            const saveWholesaleReceiptBtn = document.getElementById('saveWholesaleReceiptBtn');
            if (saveWholesaleReceiptBtn) {
                if (saveWholesaleReceiptBtn.disabled) {
                    // Already saving -- ignore this extra click/press entirely.
                    return;
                }
                saveWholesaleReceiptBtn.disabled = true;
                saveWholesaleReceiptBtn.dataset.originalHtml = saveWholesaleReceiptBtn.innerHTML;
                saveWholesaleReceiptBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
            }

            try {
                const receiptNumber = `RCT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
                const cust = customerData.customer;

                let validCustomerId = cust._customerId;

                if (!validCustomerId && cust._phone) {
                    const { data: foundCustomer, error: findError } = await supabaseClient
                        .from('wholesale_customers')
                        .select('id, customer_name, phone')
                        .eq('phone', cust._phone)
                        .maybeSingle();
                    if (!findError && foundCustomer) validCustomerId = foundCustomer.id;
                }

                if (!validCustomerId && cust._displayName) {
                    const { data: foundCustomer, error: findError } = await supabaseClient
                        .from('wholesale_customers')
                        .select('id, customer_name, phone')
                        .eq('customer_name', cust._displayName)
                        .maybeSingle();
                    if (!findError && foundCustomer) validCustomerId = foundCustomer.id;
                }
                
                if (!validCustomerId) {
                    const phone = cust._phone || `WHOLESALE-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
                    const { data: newCustomer, error: createError } = await supabaseClient
                        .from('wholesale_customers')
                        .insert([{
                            customer_name: cust._displayName || 'Unknown Wholesale Customer',
                            phone: phone,
                            address: cust._address || '',
                            customer_type: cust._subType || 'REGULAR',
                            created_at: new Date().toISOString(),
                            updated_at: new Date().toISOString()
                        }])
                        .select();
                    
                    if (createError || !newCustomer || newCustomer.length === 0) {
                        throw new Error('Failed to create wholesale customer record.');
                    }
                    validCustomerId = newCustomer[0].id;
                }
    
                const receiptData = {
                    receipt_number: receiptNumber,
                    receipt_date: receiptDate,
                    amount: amount,
                    payment_method: method,
                    reference_number: reference || null,
                    notes: notes || null,
                    status: 'Received',
                    wholesale_customer_id: validCustomerId,
                    customer_type: 'WHOLESALE'
                };
    
                const { data: receipt, error: receiptError } = await supabaseClient
                    .from('customer_receipts')
                    .insert([receiptData])
                    .select();
    
                if (receiptError) throw receiptError;
    
                const receiptId = receipt[0].id;
                const receiptInvoices = [];
                let remainingAmount = amount;

                // 🔥 CHANGED: a specific invoice/balance selection records
                // ONE receipt-invoice link against exactly that item
                // (capped to its own remaining balance, validated above) --
                // no spilling onto other invoices. "Entire Outstanding
                // Balance" falls through to the original oldest-first
                // auto-apply loop, unchanged.
                if (selectedItem && !selectedItem.isOpening) {
                    const amountToPay = Math.min(selectedItem.remaining, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            sale_id: selectedItem.saleId,
                            wholesale_customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= selectedItem.remaining ? 'paid' : 'partial',
                            is_opening_balance: false
                        });
                        remainingAmount -= amountToPay;
                    }
                } else if (selectedItem && selectedItem.isOpening) {
                    const amountToPay = Math.min(selectedItem.remaining, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            wholesale_customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= selectedItem.remaining ? 'paid' : 'partial',
                            is_opening_balance: true
                        });
                        remainingAmount -= amountToPay;
                    }
                } else {

                const outstandingInvoices = customerData.sales
                    .filter(sale => {
                        const paid = state.customerReceiptInvoices
                            .filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance)
                            .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                        return (sale.grand_total || 0) - paid > 0.01;
                    })
                    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

                for (const sale of outstandingInvoices) {
                    if (remainingAmount <= 0) break;
                    const paid = state.customerReceiptInvoices
                        .filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance)
                        .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                    const remaining = (sale.grand_total || 0) - paid;
                    const amountToPay = Math.min(remaining, remainingAmount);

                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            sale_id: sale.id,
                            wholesale_customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= remaining ? 'paid' : 'partial',
                            is_opening_balance: false
                        });
                        remainingAmount -= amountToPay;
                    }
                }

                if (remainingAmount > 0 && customerData.opening_balance_zmw > 0) {
                    const paidOpening = state.customerReceiptInvoices
                        .filter(ri => ri.wholesale_customer_id === validCustomerId && ri.is_opening_balance === true)
                        .reduce((sum, ri) => sum + (ri.amount_paid || 0), 0);
                    const remainingOpening = customerData.opening_balance_zmw - paidOpening;
                    const amountToPay = Math.min(remainingOpening, remainingAmount);
                    if (amountToPay > 0) {
                        receiptInvoices.push({
                            receipt_id: receiptId,
                            wholesale_customer_id: validCustomerId,
                            amount_paid: amountToPay,
                            payment_date: receiptDate,
                            payment_method: method,
                            payment_reference: reference || null,
                            status: amountToPay >= remainingOpening ? 'paid' : 'partial',
                            is_opening_balance: true
                        });
                        remainingAmount -= amountToPay;
                    }
                }

                } // 🔥 ADDED: closes the "else" (== 'all') branch opened above

                if (receiptInvoices.length > 0) {
                    const { error: riError } = await supabaseClient
                        .from('customer_receipt_invoices')
                        .insert(receiptInvoices);
                    if (riError) {
                        await supabaseClient.from('customer_receipts').delete().eq('id', receiptId);
                        throw riError;
                    }
                }
    
                await createReceiptGLEntry({
                    receipt_number: receiptNumber,
                    receipt_date: receiptDate,
                    amount: amount,
                    payment_method: method,
                    customer_type: 'WHOLESALE'
                });
    
                state.currentReceiptData = { customer: cust, amount, receiptNumber, paymentMethod: method, reference, notes, isWholesale: true, receiptDate };

                // 🔥 ADDED: notify the customer on WhatsApp that their
                // payment was received -- see notifyCustomerWhatsApp()'s
                // comment above for why this won't actually send anything
                // until WhatsApp is fully set up. Fire-and-forget, never
                // blocks the receipt save itself.
                notifyCustomerWhatsApp(
                    cust._phone,
                    WHATSAPP_TEMPLATES.RECEIPT_CONFIRMED,
                    [
                        cust._displayName || 'Customer',
                        receiptNumber,
                        `ZK${formatNumber(amount)}`,
                        `ZK${formatNumber(Math.max(0, customerData.receivable - amount))}`
                    ]
                );

                safeToast(`Receipt recorded! ZK${formatNumber(amount)} received`, 'success');
                document.getElementById('wholesaleReceiptModal').classList.remove('show');
    
                setTimeout(() => {
                    document.getElementById('printReceiptModal')?.classList.add('show');
                }, 500);
    
                await refreshReceivableList();

            } catch (error) {
                console.error('Error saving receipt:', error);
                safeToast('Error saving receipt: ' + error.message, 'error');
            } finally {
                // 🔥 ADDED: guaranteed to run whether the save succeeded or
                // failed -- the button is never left stuck disabled or
                // stuck showing "Saving...".
                if (saveWholesaleReceiptBtn) {
                    saveWholesaleReceiptBtn.disabled = false;
                    if (saveWholesaleReceiptBtn.dataset.originalHtml) {
                        saveWholesaleReceiptBtn.innerHTML = saveWholesaleReceiptBtn.dataset.originalHtml;
                        delete saveWholesaleReceiptBtn.dataset.originalHtml;
                    }
                }
            }
        };

        // ============================================
        // GL ACCOUNTING ENTRY FOR RECEIPT
        // ============================================
    
        async function createReceiptGLEntry(receiptData) {
            try {
                const accountCodes = await getAccountCodesFromChartOfAccounts();
                if (!accountCodes) return createReceiptGLFallback(receiptData);
    
                const entryDate = receiptData.receipt_date || new Date().toISOString().split('T')[0];
                const journalNumber = `RCT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    
                const cashMap = {
                    'Cash': accountCodes.cash_zmw || '1111',
                    'Bank Transfer': accountCodes.bank_zmw || '1121'
                };
                const cashAccount = cashMap[receiptData.payment_method] || accountCodes.cash_zmw || '1111';
                const receivableAccount = accountCodes.accounts_receivable || '1200';
    
                const { data: journal, error: journalError } = await supabaseClient
                    .from('journal_entries')
                    .insert([{
                        entry_date: entryDate,
                        reference: receiptData.receipt_number || journalNumber,
                        description: `Receipt: ${receiptData.receipt_number} - ${receiptData.customer_type || 'Customer'}`,
                        journal_number: journalNumber,
                        status: 'Posted',
                        created_at: new Date().toISOString()
                    }])
                    .select();
    
                if (journalError) throw journalError;
    
                await supabaseClient.from('journal_lines').insert([
                    {
                        journal_entry_id: journal[0].id,
                        account_code: cashAccount,
                        description: `${receiptData.payment_method} payment: ${receiptData.receipt_number}`,
                        debit: receiptData.amount,
                        credit: 0
                    },
                    {
                        journal_entry_id: journal[0].id,
                        account_code: receivableAccount,
                        description: `Clearing AR: ${receiptData.receipt_number}`,
                        debit: 0,
                        credit: receiptData.amount
                    }
                ]);
    
                console.log(`✅ GL Entry created for Receipt: ${journalNumber}`);
            } catch (error) {
                console.error('Error creating GL entry:', error);
                safeToast('Receipt saved, but GL entry failed', 'warning');
            }
        }
    
        async function createReceiptGLFallback(receiptData) {
            const entryDate = receiptData.receipt_date || new Date().toISOString().split('T')[0];
            const journalNumber = `RCT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
            const cashMap = { 'Cash': '1111', 'Bank Transfer': '1121' };
            const cashAccount = cashMap[receiptData.payment_method] || '1111';
    
            const { data: journal } = await supabaseClient
                .from('journal_entries')
                .insert([{
                    entry_date: entryDate,
                    reference: receiptData.receipt_number || journalNumber,
                    description: `Receipt: ${receiptData.receipt_number}`,
                    journal_number: journalNumber,
                    status: 'Posted',
                    created_at: new Date().toISOString()
                }])
                .select();
    
            if (journal) {
                await supabaseClient.from('journal_lines').insert([
                    { journal_entry_id: journal[0].id, account_code: cashAccount, debit: receiptData.amount, credit: 0, description: `${receiptData.payment_method} payment` },
                    { journal_entry_id: journal[0].id, account_code: '1200', debit: 0, credit: receiptData.amount, description: 'Clearing AR' }
                ]);
            }
        }

        // ============================================
        // STATEMENT FUNCTIONS
        // ============================================
    
        window.openRetailStatement = function(customerId) {
            const data = calculateRetailReceivables().find(c => c.customer._id === customerId || c.customer._customerId === customerId);
            if (!data) { safeToast('Customer not found', 'error'); return; }
            openStatement(data.customer, data);
        };
    
        window.openWholesaleStatement = function(customerId) {
            const data = calculateWholesaleReceivables().find(c => c.customer._id === customerId || c.customer._customerId === customerId);
            if (!data) { safeToast('Customer not found', 'error'); return; }
            openStatement(data.customer, data);
        };
    
        // ============================================
        // CUSTOMER STATEMENT -- same layout as the Supplier Statement
        // ============================================
        // 🔥 CHANGED (by request, "take idea from payable to make it more
        // accurate"): the customer statement used to be a plain
        //   Date | Type | Reference | Amount | Balance
        // list. A payment (e.g. DR JAVIA MEDICAL CENTER-NDOLA's bank
        // transfer FC1371) showed no description of what it settled, and
        // nothing showed which invoices were still open. It now uses the
        // exact layout of the Supplier Statement on the Payments page:
        //   Date | Invoice # | Type | Reference | Amount DUE | Amount PAID | Balance
        // followed by three "for information" columns -- Paid so far |
        // PAID ON | Remaining -- that NEVER affect the balance.
        //   Balance = previous balance + Amount DUE - Amount PAID
        // One receipt = ONE row (even when it settles several invoices); its
        // Invoice # cell lists everything it covered, e.g.
        // "Opening Balance/GPI-2026-584782-9163".
        // The closing balance is unchanged: opening + invoices - receipts
        // (the same figure the receivables list shows).

        // Local-time YYYY-MM-DD key for a date-only string ("2026-09-29") or
        // a full timestamp, so rows sort by real calendar date and never by
        // a locale-formatted string.
        function statementDateKey(value) {
            if (!value) return '0000-00-00';
            if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
            const d = new Date(value);
            if (isNaN(d.getTime())) return '0000-00-00';
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        }
        function statementDateLabel(key) {
            return new Date(key + 'T00:00:00').toLocaleDateString();
        }
        function escapeStatementHtml(value) {
            return String(value == null ? '' : value)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }

        function buildCustomerStatementLedger(customer, customerData) {
            const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
            const opening = round2(customerData.opening_balance_zmw || 0);
            const custId = customer._customerId || customer._id || null;
            const idField = customer._source === 'wholesale' ? 'wholesale_customer_id' : 'customer_id';
            const allLinks = state.customerReceiptInvoices || [];
            const lineKey = ri => statementDateKey(ri.payment_date || ri.created_at);
            const latestKey = lines => lines.reduce((m, ri) => (lineKey(ri) > m ? lineKey(ri) : m), '');
            // 🔥 CHANGED (by request): the grey PAID ON cell used to show only
            // the LATEST payment date, so an opening balance paid three times
            // looked like it was paid once. Now every payment is listed on its
            // own line -- "date - amount" -- oldest first. A single payment
            // still shows just its date.
            const paidOnText = lines => {
                if (!lines.length) return '';
                const sorted = [...lines].sort((a, b) => lineKey(a).localeCompare(lineKey(b)));
                if (sorted.length === 1) return statementDateLabel(lineKey(sorted[0]));
                return sorted
                    .map(ri => statementDateLabel(lineKey(ri)) + '  -  ZK' + formatNumber(ri.amount_paid || 0))
                    .join('\n');
            };

            const openingLinks = custId
                ? allLinks.filter(ri => ri.is_opening_balance === true && ri[idField] === custId)
                : [];
            const paidOpening = round2(openingLinks.reduce((s, ri) => s + (ri.amount_paid || 0), 0));

            const events = [];
            let seq = 0;

            // ---- invoices (sales) ----
            (customerData.sales || []).forEach(sale => {
                const amount = round2(sale.gross_total != null ? sale.gross_total : (sale.grand_total || 0));
                const netAmount = round2(sale.grand_total || 0);
                const invoiceNumber = sale.sale_id || ('INV-' + String(sale.id).slice(0, 8));
                const invoiceKey = statementDateKey(sale.created_at);
                const links = allLinks.filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance);
                const paidAmount = round2(links.reduce((s, ri) => s + (ri.amount_paid || 0), 0));
                events.push({
                    key: invoiceKey, order: 0, seq: seq++,
                    stamp: new Date(sale.created_at || 0).getTime() || 0,
                    row: {
                        type: 'Sale', reference: sale.claim_number || '-',
                        due: amount, amount: amount,
                        isOpening: false, isPayment: false,
                        invoiceNumber: invoiceNumber,
                        invoiceRefs: [{ label: invoiceNumber, saleId: sale.id }],
                        paidSoFar: paidAmount, remaining: round2(netAmount - paidAmount),
                        paidOn: paidOnText(links)
                    }
                });
            });

            // ---- credit notes: reduce the invoice; a refund paid back out is owed again ----
            const customerSaleIds = new Set((customerData.sales || []).map(sx => sx.id));
            (state.saleCreditNotes || []).filter(cn => customerSaleIds.has(cn.sale_id)).forEach(cn => {
                const cnKey = statementDateKey(cn.created_at);
                const cnStamp = new Date(cn.created_at || 0).getTime() || 0;
                const cnAmt = round2(cn.total_amount || 0);
                const refund = round2(cn.refund_amount || 0);
                const refs = [{ label: cn.sale_number, saleId: cn.sale_id }];
                if (cnAmt > 0) {
                    events.push({
                        key: cnKey, order: 2, seq: seq++, stamp: cnStamp,
                        row: { type: 'Credit Note', reference: cn.credit_note_number, notes: cn.reason || '',
                               due: 0, amount: -cnAmt, credit: cnAmt, isOpening: false, isPayment: true,
                               invoiceNumber: cn.sale_number, invoiceRefs: refs }
                    });
                }
                if (refund > 0) {
                    events.push({
                        key: cnKey, order: 3, seq: seq++, stamp: cnStamp,
                        row: { type: 'Refund paid', reference: cn.credit_note_number,
                               due: refund, amount: refund, isOpening: false, isPayment: false,
                               invoiceNumber: cn.sale_number, invoiceRefs: refs, paidSoFar: 0, remaining: 0, paidOn: '' }
                    });
                }
            });

            // ---- receipts (one row per receipt) ----
            (customerData.receipts || []).forEach(r => {
                const links = allLinks.filter(ri => ri.receipt_id === r.id);
                const labels = [];
                const refIds = {};
                links.forEach(ri => {
                    let label = null;
                    if (ri.is_opening_balance) label = 'Opening Balance';
                    else {
                        const sale = (state.sales || []).find(s => s.id === ri.sale_id);
                        label = sale ? sale.sale_id : null;
                        if (sale) refIds[sale.sale_id] = sale.id;
                    }
                    if (label && !labels.includes(label)) labels.push(label);
                });
                // Opening Balance first, then invoices in date order
                labels.sort((a, b) => (a === 'Opening Balance' ? -1 : b === 'Opening Balance' ? 1 : 0));
                const amount = round2(r.amount || 0);
                const allocated = round2(links.reduce((s, ri) => s + (ri.amount_paid || 0), 0));
                let invoiceText = labels.length ? labels.join('/') : 'Not allocated';
                if (labels.length && Math.abs(allocated - amount) > 0.01) {
                    invoiceText += ' (ZK' + formatNumber(allocated) + ' of ZK' + formatNumber(amount) + ' allocated)';
                }
                const invoiceSuffix = invoiceText.slice((labels.length ? labels.join('/') : 'Not allocated').length);
                const refParts = [r.reference_number, r.receipt_number].filter(Boolean);
                events.push({
                    key: statementDateKey(r.receipt_date), order: 1, seq: seq++,
                    stamp: new Date(r.created_at || 0).getTime() || 0,
                    row: {
                        type: 'Receipt', method: r.payment_method,
                        reference: refParts.join(' / ') || 'RECEIPT',
                        notes: r.notes || '',
                        due: 0, amount: -amount, credit: amount,
                        isOpening: false, isPayment: true,
                        invoiceNumber: invoiceText,
                        invoiceRefs: labels.map(l => ({ label: l, saleId: refIds[l] || '' })),
                        invoiceSuffix: invoiceSuffix
                    }
                });
            });

            // Same day: invoices first, then receipts; otherwise by entry time.
            events.sort((a, b) =>
                a.key.localeCompare(b.key) || a.order - b.order || a.stamp - b.stamp || a.seq - b.seq
            );

            const rows = [];
            let running = opening;
            if (opening > 0 || openingLinks.length > 0) {
                rows.push({
                    date: 'Opening Balance', type: 'Opening Balance', reference: 'Opening',
                    due: opening, amount: opening, balance: running, isOpening: true, invoiceNumber: '-',
                    paidSoFar: paidOpening, remaining: round2(opening - paidOpening),
                    paidOn: paidOnText(openingLinks)
                });
            }
            events.forEach(ev => {
                running = round2(running + ev.row.amount); // invoices add, receipts are already negative
                rows.push(Object.assign({ date: statementDateLabel(ev.key), balance: running }, ev.row));
            });
            return rows;
        }

        // ---- shared HTML for the statement table (modal + print) ----
        const STMT_INFO_STYLE = 'background:#f8fafc; color:#64748b; font-size:0.85em;';

        function statementHeadHtml() {
            return `
                    <tr>
                        <th>Date</th>
                        <th>Invoice #</th>
                        <th>Type</th>
                        <th>Reference</th>
                        <th style="text-align: right;">Amount (ZMW) DUE</th>
                        <th style="text-align: right;">Amount (ZMW) PAID</th>
                        <th style="text-align: right;">Balance (ZMW)</th>
                        <th style="text-align: right; ${STMT_INFO_STYLE}">Paid so far (ZMW)</th>
                        <th style="text-align: right; ${STMT_INFO_STYLE}">PAID ON</th>
                        <th style="text-align: right; ${STMT_INFO_STYLE}">Remaining (ZMW)</th>
                    </tr>`;
        }

        // The ten cell texts of one statement row. Used by the screen/print
        // table AND the PDF download, so all three always show the same figures.
        function statementRowCells(t) {
            const f = n => 'ZK' + formatNumber(n);
            const isPayment = !!t.isPayment;
            return [
                t.date,
                t.invoiceNumber || '-',
                t.type + (t.method ? ' (' + t.method + ')' : ''),
                t.reference,
                isPayment ? '-' : f(t.due !== undefined ? t.due : t.amount),   // Amount DUE
                isPayment ? f(Math.abs(t.amount)) : '',                         // Amount PAID
                f(t.balance),                                                   // Balance
                isPayment ? '-' : f(t.paidSoFar || 0),                          // Paid so far (info)
                isPayment ? '-' : (t.paidOn || ''),                             // PAID ON (info)
                isPayment ? '-' : f(t.remaining || 0)                           // Remaining (info)
            ];
        }

        // `clickable` is true only for the on-screen statement: each invoice
        // number that belongs to a sale then opens that invoice. The printed
        // copy keeps plain text.
        function statementInvoiceCellHtml(t, plain, clickable) {
            const refs = t.invoiceRefs || [];
            if (!clickable || !refs.some(r => r.saleId)) return `<strong>${plain}</strong>`;
            const link = r => r.saleId
                ? `<a href="#" onclick="openStatementInvoice('${escapeStatementHtml(r.saleId)}'); return false;" title="Open this invoice"
                      style="color:#2563eb; text-decoration:none;"
                      onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${escapeStatementHtml(r.label)}</a>`
                : escapeStatementHtml(r.label);
            return `<strong>${refs.map(link).join('/')}${escapeStatementHtml(t.invoiceSuffix || '')}</strong>`;
        }

        function statementRowHtml(t, clickable) {
            const isPayment = !!t.isPayment;
            const c = statementRowCells(t).map(escapeStatementHtml).map(x => x.replace(/\n/g, '<br>'));
            const notes = t.notes ? `<div style="font-size:0.85em;color:#64748b;">${escapeStatementHtml(t.notes)}</div>` : '';
            return `
                <tr class="${t.isOpening ? 'total-row' : ''}">
                    <td>${c[0]}</td>
                    <td>${statementInvoiceCellHtml(t, c[1], clickable)}</td>
                    <td>${c[2]}</td>
                    <td>${c[3]}${notes}</td>
                    <td class="text-right ${!isPayment && t.amount > 0 ? 'debit' : ''}">${c[4]}</td>
                    <td class="text-right ${isPayment ? 'credit' : ''}">${c[5]}</td>
                    <td class="text-right"><strong>${c[6]}</strong></td>
                    <td class="text-right" style="${STMT_INFO_STYLE}">${c[7]}</td>
                    <td class="text-right" style="${STMT_INFO_STYLE} white-space:nowrap;">${c[8]}</td>
                    <td class="text-right" style="${STMT_INFO_STYLE}">${c[9]}</td>
                </tr>`;
        }

        function statementFootHtml(closingBalance) {
            return `
                    <tr class="total-row">
                        <td colspan="6" style="text-align: right;">Closing Balance (ZMW):</td>
                        <td style="text-align: right; color: ${closingBalance > 0 ? '#dc2626' : '#15803d'};">ZK${formatNumber(closingBalance)}</td>
                        <td colspan="3" style="${STMT_INFO_STYLE}"></td>
                    </tr>`;
        }

        function statementTableHtml(transactions, closingBalance, clickable) {
            return `
            <table class="statement-table">
                <thead>${statementHeadHtml()}
                </thead>
                <tbody>${transactions.map(t => statementRowHtml(t, clickable)).join('')}
                </tbody>
                <tfoot>${statementFootHtml(closingBalance)}
                </tfoot>
            </table>`;
        }

        function statementCustomerBlockHtml(customer, customerType, customerSubType) {
            return `
                <strong>Statement For:</strong> ${escapeStatementHtml(customer._displayName)}<br>
                ${escapeStatementHtml(customer._address || '')} ${customer._phone ? '| Phone: ' + escapeStatementHtml(customer._phone) : ''}<br>
                Client Type: ${escapeStatementHtml(customerType)} (${escapeStatementHtml(customerSubType)})
                ${customer.nhima_number ? '<br>NHIMA #: ' + escapeStatementHtml(customer.nhima_number) : ''}`;
        }

        function openStatement(customer, customerData) {
            const transactions = buildCustomerStatementLedger(customer, customerData);
            const closingBalance = transactions.length
                ? transactions[transactions.length - 1].balance
                : (customerData.opening_balance_zmw || 0);

            state.currentStatementData = {
                customer: customer,
                customerData: customerData,
                transactions: transactions,
                closingBalance: closingBalance,
                customerType: customer._type || 'RETAIL',
                customerSubType: customer._subType || 'REGULAR'
            };

            renderStatement(state.currentStatementData);

            const modal = document.getElementById('statementModal');
            if (modal) modal.classList.add('show');
        }

        // ADDED: clicking an invoice number on the customer statement opens that
        // invoice (items, totals, what has been paid) in a read-only window.
        window.openStatementInvoice = async function(saleId) {
            try {
                let sale = (state.sales || []).find(x => x.id === saleId);
                if (!sale) {
                    const { data, error } = await supabaseClient.from('sales').select('*').eq('id', saleId).single();
                    if (error) throw error;
                    sale = data;
                }
                const esc = escapeStatementHtml;
                const items = Array.isArray(sale.items) ? sale.items : [];
                const cust = sale.customer_data || {};
                const paidLinks = (state.customerReceiptInvoices || []).filter(ri => ri.sale_id === sale.id && !ri.is_opening_balance);
                const paid = paidLinks.reduce((sum, ri) => sum + (parseFloat(ri.amount_paid) || 0), 0);
                const grand = (sale.gross_total != null ? (parseFloat(sale.grand_total) || 0) : (parseFloat(sale.grand_total) || 0) - (parseFloat(sale.credited_amount) || 0)) || 0;
                const num = v => 'ZK' + formatNumber(parseFloat(v) || 0);
                const payType = (sale.payment && sale.payment.type) || '-';
                const detail = (label, value) => `<div style="display:flex; justify-content:space-between; gap:16px; padding:6px 0; border-bottom:1px solid #f1f5f9;"><span style="color:#64748b;">${label}</span><span style="text-align:right;">${value}</span></div>`;
                const cell = 'padding:7px; border:1px solid #e2e8f0;';

                const old = document.getElementById('statementInvoiceOverlay');
                if (old) old.remove();
                const overlay = document.createElement('div');
                overlay.id = 'statementInvoiceOverlay';
                overlay.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15,23,42,0.6); z-index:3000; display:flex; justify-content:center; align-items:center; padding:20px; box-sizing:border-box;';
                overlay.innerHTML = `
                    <div style="background:#fff; border-radius:12px; width:100%; max-width:860px; max-height:90vh; display:flex; flex-direction:column; box-shadow:0 20px 50px rgba(0,0,0,0.4);">
                        <div style="display:flex; justify-content:space-between; align-items:center; padding:14px 20px; border-bottom:1px solid #e2e8f0;">
                            <strong style="font-size:1.05rem;">Invoice ${esc(sale.sale_id)}</strong>
                            <button type="button" id="statementInvoiceClose" style="background:none; border:none; font-size:1.4rem; cursor:pointer; color:#64748b;">&times;</button>
                        </div>
                        <div style="padding:14px 20px; overflow:auto; font-size:0.88rem;">
                            <div style="display:grid; grid-template-columns:1fr 1fr; gap:0 30px;">
                                <div>
                                    ${detail('Invoice #', `<strong>${esc(sale.sale_id)}</strong>`)}
                                    ${detail('Date', esc(sale.created_at ? new Date(sale.created_at).toLocaleString() : '-'))}
                                    ${detail('Customer', esc(cust.customer_name || cust.name || '-'))}
                                    ${cust.phone ? detail('Phone', esc(cust.phone)) : ''}
                                </div>
                                <div>
                                    ${detail('Client type', esc((sale.client_type || '-') + (sale.client_sub_type ? ' (' + sale.client_sub_type + ')' : '')))}
                                    ${detail('Payment', esc(payType))}
                                    ${detail('Status', esc(sale.status || '-'))}
                                    ${sale.claim_number ? detail('Claim #', esc(sale.claim_number)) : ''}
                                </div>
                            </div>
                            <table style="width:100%; border-collapse:collapse; margin-top:14px; font-size:0.82rem;">
                                <thead><tr style="background:#f1f5f9;">
                                    <th style="text-align:left; ${cell}">#</th>
                                    <th style="text-align:left; ${cell}">Product</th>
                                    <th style="text-align:left; ${cell}">Batch</th>
                                    <th style="text-align:left; ${cell}">Expiry</th>
                                    <th style="text-align:right; ${cell}">Qty</th>
                                    <th style="text-align:right; ${cell}">Rate</th>
                                    <th style="text-align:right; ${cell}">Total</th>
                                </tr></thead>
                                <tbody>${items.length ? items.map((it, i) => `<tr>
                                    <td style="${cell}">${i + 1}</td>
                                    <td style="${cell}"><strong>${esc(it.product_name || it.name || 'Unknown')}</strong></td>
                                    <td style="${cell}">${esc(it.batch_number || '-')}</td>
                                    <td style="${cell}">${esc(it.expiry || '-')}</td>
                                    <td style="${cell} text-align:right;">${esc(it.qty != null ? it.qty : (it.quantity != null ? it.quantity : ''))}</td>
                                    <td style="${cell} text-align:right;">${num(it.rate != null ? it.rate : it.unit_price)}</td>
                                    <td style="${cell} text-align:right;">${num(it.total)}</td>
                                </tr>`).join('') : `<tr><td colspan="7" style="padding:20px; text-align:center; color:#94a3b8;">No items recorded on this invoice.</td></tr>`}</tbody>
                            </table>
                            <div style="margin-top:12px; margin-left:auto; max-width:320px;">
                                ${detail('Subtotal', num(sale.subtotal))}
                                ${(parseFloat(sale.tax) || 0) ? detail('Tax', num(sale.tax)) : ''}
                                ${detail('<strong>Invoice total</strong>', `<strong>${num(grand)}</strong>`)}
                                ${paid > 0 ? detail('Paid so far (receipts)', num(paid)) : ''}
                                ${detail('Remaining', `<strong style="color:${grand - paid > 0.005 ? '#dc2626' : '#15803d'};">${num(Math.max(0, grand - paid))}</strong>`)}
                            </div>
                            ${payType === 'Cash' ? '<p style="margin:10px 0 0; color:#64748b; font-size:0.78rem;">Cash sale: paid at the time of sale, so it does not appear in receipts.</p>' : ''}
                        </div>
                        <div style="padding:12px 20px; border-top:1px solid #e2e8f0; text-align:right;">
                            <button type="button" id="statementInvoiceClose2" style="padding:6px 18px; border:1px solid #cbd5e1; border-radius:6px; background:#fff; cursor:pointer;">Close</button>
                        </div>
                    </div>`;
                document.body.appendChild(overlay);
                const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
                const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
                document.addEventListener('keydown', onKey, true);
                overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
                overlay.querySelector('#statementInvoiceClose').addEventListener('click', close);
                overlay.querySelector('#statementInvoiceClose2').addEventListener('click', close);
            } catch (error) {
                console.error('Error opening invoice from statement:', error);
                safeToast('Could not open the invoice: ' + error.message, 'error');
            }
        };

        function renderStatement(data) {
            const { customer, customerData, transactions, closingBalance, customerType, customerSubType } = data;
            const openingBalance = customerData?.opening_balance_zmw || 0;

            const html = `
                <style>
                    #statementContent .statement-table th, #statementContent .statement-table td { padding: 6px 7px; font-size: 0.78rem; }
                </style>
                <div class="statement-header">
                    <h2 style="margin-bottom:2px;">Griffins Medicals Limited</h2>
                    <p style="margin:0 0 12px; color:#64748b; font-size:0.8rem; text-transform:uppercase; letter-spacing:0.05em;">Customer Statement</p>
                    <div style="text-align:left; background:#f8fafc; padding:10px 15px; border-radius:6px; font-size:0.9rem;">
                        ${statementCustomerBlockHtml(customer, customerType, customerSubType)}
                    </div>
                </div>
                <div class="statement-info">
                    <table>
                        <tr>
                            <td class="label">Opening Balance (ZMW):</td>
                            <td>ZK${formatNumber(openingBalance)}</td>
                            <td class="label">Closing Balance (ZMW):</td>
                            <td style="font-weight:bold;color:${closingBalance > 0 ? '#dc2626' : '#15803d'};">ZK${formatNumber(closingBalance)}</td>
                        </tr>
                    </table>
                </div>
                <div style="text-align:right; margin:0 0 8px;">
                    <button type="button" id="customerStatementPdfBtn" onclick="downloadCustomerStatementPDF()"
                        style="padding:6px 14px; border:1px solid #cbd5e1; border-radius:6px; background:#fff; cursor:pointer; font-size:0.85rem;">
                        Download PDF
                    </button>
                </div>
                ${transactions.length === 0
                    ? '<p style="text-align:center; padding:30px; color:#94a3b8;">No transactions found.</p>'
                    : `<div style="overflow-x:auto;">${statementTableHtml(transactions, closingBalance, true)}</div>
                       <p style="font-size:0.72rem; color:#94a3b8; margin:6px 2px 0;">
                           Balance = previous balance + Amount DUE &minus; Amount PAID. The grey columns (Paid so far, PAID ON, Remaining) are for information only and do not change the balance.
                       </p>`}
            `;

            const content = document.getElementById('statementContent');
            if (content) content.innerHTML = html;
        }

        // ============================================
        // PRINT FUNCTIONS
        // ============================================

        window.printStatement = function() {
            const data = state.currentStatementData;
            if (!data) { safeToast('No statement data to print', 'error'); return; }

            const { customer, customerData, transactions, closingBalance, customerType, customerSubType } = data;
            const printWindow = window.open('', '_blank', 'width=900,height=650');
            if (!printWindow) { safeToast('Please allow popups', 'error'); return; }

            printWindow.document.write(`
                <!DOCTYPE html><html><head><title>Customer Statement - ${escapeStatementHtml(customer._displayName)}</title>
                <style>
                    body { font-family: Arial, sans-serif; padding: 20px; max-width: 1150px; margin: 0 auto; }
                    .statement-header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 15px; margin-bottom: 20px; }
                    .statement-header h1 { margin: 0; color: #0f172a; font-size: 1.5rem; }
                    .statement-subtitle { margin: 4px 0 15px 0; color: #64748b; font-size: 0.95rem; text-transform: uppercase; letter-spacing: 0.05em; }
                    .statement-for { text-align: left; background: #f8fafc; padding: 10px 15px; border-radius: 6px; font-size: 0.9rem; line-height: 1.6; }
                    .statement-info { background: #f8fafc; padding: 15px; border-radius: 6px; margin-bottom: 20px; }
                    .statement-info table { width: 100%; }
                    .statement-info td { padding: 4px 8px; }
                    .statement-info .label { font-weight: 600; width: 150px; }
                    table { width: 100%; border-collapse: collapse; margin: 15px 0; font-size: 0.9rem; }
                    th { background: #f1f5f9; padding: 10px; text-align: left; border: 1px solid #e2e8f0; }
                    td { padding: 10px; border: 1px solid #e2e8f0; }
                    .statement-table th, .statement-table td { padding: 6px 7px; font-size: 0.78rem; }
                    .text-right { text-align: right; }
                    .total-row { font-weight: bold; background: #f8fafc; }
                    .credit { color: #15803d; }
                    .debit { color: #dc2626; }
                    @media print { body { margin: 0; padding: 10px; } }
                </style></head>
                <body>
                    <div class="statement-header">
                        <h1>Griffins Medicals Limited</h1>
                        <p class="statement-subtitle">Customer Statement</p>
                        <div class="statement-for">${statementCustomerBlockHtml(customer, customerType, customerSubType)}</div>
                    </div>
                    <div class="statement-info"><table>
                        <tr><td class="label">Opening Balance (ZMW):</td><td>ZK${formatNumber(customerData?.opening_balance_zmw || 0)}</td></tr>
                        <tr><td class="label">Closing Balance (ZMW):</td><td style="font-weight:bold;color:${closingBalance > 0 ? '#dc2626' : '#15803d'};">ZK${formatNumber(closingBalance)}</td></tr>
                    </table></div>
                    ${statementTableHtml(transactions, closingBalance)}
                    <p style="font-size:0.75rem;color:#64748b;">The grey columns (Paid so far, PAID ON, Remaining) are for information only.</p>
                    <div style="text-align:center;margin-top:30px;padding-top:20px;border-top:1px solid #e2e8f0;color:#64748b;font-size:0.9rem;">
                        <p>This is a computer-generated statement.</p>
                        <p>Generated on: ${new Date().toLocaleString()}</p>
                    </div>
                </body></html>
            `);
            printWindow.document.close();
            setTimeout(() => { printWindow.focus(); printWindow.print(); }, 500);
        };

        // ============================================
        // STATEMENT PDF DOWNLOAD
        // ============================================
        // Same layout and same figures as the on-screen / printed statement
        // (rows come from statementRowCells), saved as a real PDF file.
        // jsPDF is loaded on demand, exactly like the Supplier Statement PDF.
        async function ensureStatementPdfLibs() {
            const load = src => new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = src;
                s.onload = resolve;
                s.onerror = () => reject(new Error('Could not load the PDF library -- check your internet connection.'));
                document.head.appendChild(s);
            });
            if (!(window.jspdf && window.jspdf.jsPDF)) {
                await load('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js');
            }
            const probe = new window.jspdf.jsPDF();
            if (typeof probe.autoTable !== 'function') {
                await load('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
            }
        }

        function buildCustomerStatementPdf(data) {
            const { jsPDF } = window.jspdf;
            const { customer, customerData, transactions, closingBalance, customerType, customerSubType } = data;
            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
            const pageW = doc.internal.pageSize.getWidth();
            const f = n => 'ZK' + formatNumber(n);

            doc.setTextColor(15, 23, 42);
            doc.setFont(undefined, 'bold');
            doc.setFontSize(16);
            doc.text('Griffins Medicals Limited', pageW / 2, 14, { align: 'center' });
            doc.setFont(undefined, 'normal');
            doc.setFontSize(9);
            doc.setTextColor(100, 116, 139);
            doc.text('CUSTOMER STATEMENT', pageW / 2, 19.5, { align: 'center' });

            doc.setTextColor(15, 23, 42);
            doc.setFontSize(10);
            let y = 28;
            const info = [
                ['Statement For:', String(customer._displayName || '')],
                ['Address / Phone:', [customer._address, customer._phone].filter(Boolean).join('  |  ') || '-'],
                ['Client Type:', customerType + ' (' + customerSubType + ')'],
                ['Opening Balance (ZMW):', f(customerData?.opening_balance_zmw || 0)],
                ['Closing Balance (ZMW):', f(closingBalance)]
            ];
            info.forEach(([label, value]) => {
                doc.setFont(undefined, 'bold');
                doc.text(label, 14, y);
                doc.setFont(undefined, 'normal');
                doc.text(value, 64, y);
                y += 5.5;
            });

            const head = [[
                'Date', 'Invoice #', 'Type', 'Reference',
                'Amount (ZMW) DUE', 'Amount (ZMW) PAID', 'Balance (ZMW)',
                'Paid so far (ZMW)', 'PAID ON', 'Remaining (ZMW)'
            ]];
            const body = transactions.map(t => statementRowCells(t));
            const infoFill = [248, 250, 252];
            const infoText = [100, 116, 139];

            doc.autoTable({
                startY: y + 3,
                head: head,
                body: body,
                foot: [[
                    { content: 'Closing Balance (ZMW):', colSpan: 6, styles: { halign: 'right' } },
                    { content: f(closingBalance), styles: { halign: 'right', textColor: closingBalance > 0 ? [220, 38, 38] : [21, 128, 61] } },
                    { content: '', colSpan: 3 }
                ]],
                showFoot: 'lastPage',
                theme: 'grid',
                margin: { left: 10, right: 10, bottom: 14 },
                styles: { fontSize: 8, cellPadding: 1.8, lineColor: [226, 232, 240], lineWidth: 0.2, textColor: [15, 23, 42], overflow: 'linebreak' },
                headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'left' },
                footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
                columnStyles: {
                    0: { cellWidth: 24 }, 1: { cellWidth: 44 }, 2: { cellWidth: 34 }, 3: { cellWidth: 30 },
                    4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' },
                    7: { halign: 'right', fillColor: infoFill, textColor: infoText },
                    8: { halign: 'right', fillColor: infoFill, textColor: infoText },
                    9: { halign: 'right', fillColor: infoFill, textColor: infoText }
                },
                didParseCell: function (h) {
                    const col = h.column.index;
                    if (h.section === 'head') {
                        if (col >= 4) h.cell.styles.halign = 'right';
                        if (col >= 7) { h.cell.styles.fillColor = infoFill; h.cell.styles.textColor = infoText; }
                    }
                    if (h.section === 'body') {
                        const t = transactions[h.row.index];
                        if (t && t.isOpening) h.cell.styles.fontStyle = 'bold';
                        if (t && col === 1) h.cell.styles.fontStyle = 'bold';
                        if (t && t.isPayment && col === 5) h.cell.styles.textColor = [21, 128, 61];
                        if (t && !t.isPayment && col === 4 && t.amount > 0) h.cell.styles.textColor = [220, 38, 38];
                    }
                    if (h.section === 'foot' && col >= 7) { h.cell.styles.fillColor = infoFill; }
                },
                didDrawPage: function () {
                    const pageH = doc.internal.pageSize.getHeight();
                    doc.setFontSize(7.5);
                    doc.setFont(undefined, 'normal');
                    doc.setTextColor(100, 116, 139);
                    doc.text('This is a computer-generated statement. Generated on: ' + new Date().toLocaleString(), 10, pageH - 7);
                    doc.text('Page ' + doc.internal.getNumberOfPages(), pageW - 10, pageH - 7, { align: 'right' });
                }
            });

            const endY = (doc.lastAutoTable && doc.lastAutoTable.finalY) || y + 20;
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text('Balance = previous balance + Amount DUE - Amount PAID. The grey columns (Paid so far, PAID ON, Remaining) are for information only.', 10, endY + 5);
            return doc;
        }

        window.downloadCustomerStatementPDF = async function() {
            const data = state.currentStatementData;
            if (!data || !data.transactions || data.transactions.length === 0) {
                safeToast('No statement data to download', 'error');
                return;
            }
            const btn = document.getElementById('customerStatementPdfBtn');
            const original = btn ? btn.innerHTML : '';
            if (btn) { btn.disabled = true; btn.innerHTML = 'Preparing PDF...'; }
            try {
                await ensureStatementPdfLibs();
                const doc = buildCustomerStatementPdf(data);
                const safeName = String(data.customer._displayName || 'Customer').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
                doc.save('Customer_Statement_' + safeName + '_' + statementDateKey(new Date()) + '.pdf');
            } catch (error) {
                console.error('Customer statement PDF failed:', error);
                safeToast('Could not create the PDF: ' + error.message, 'error');
            } finally {
                if (btn) { btn.disabled = false; btn.innerHTML = original; }
            }
        };
    
        window.printReceiptDocument = async function() {
            const data = state.currentReceiptData;
            if (!data) { safeToast('No receipt data to print', 'error'); return; }

            // 🔥 CHANGED: the shared window-level getCompanySettings() helper
            // (assets/js/shared-company-settings.js) no longer exists on the
            // site, so calling it here threw "getCompanySettings is not
            // defined" the moment a receipt was printed. Self-contained now:
            // reads the same single `company_settings` row directly, with a
            // hardcoded fallback if that fails for any reason.
            let companySettings;
            try {
                const { data: settingsRow, error: settingsError } = await supabaseClient
                    .from('company_settings')
                    .select('company_name, address, phone')
                    .eq('id', 1)
                    .maybeSingle();
                companySettings = (!settingsError && settingsRow) ? {
                    company_name: settingsRow.company_name || 'GRIFFINS MEDICALS LIMITED',
                    address: settingsRow.address || 'Plot 3534, Freedomway, Lusaka',
                    phone: settingsRow.phone || '+260 97 000 0000'
                } : { company_name: 'GRIFFINS MEDICALS LIMITED', address: 'Plot 3534, Freedomway, Lusaka', phone: '+260 97 000 0000' };
            } catch (e) {
                console.warn('Could not load company_settings, using defaults:', e);
                companySettings = { company_name: 'GRIFFINS MEDICALS LIMITED', address: 'Plot 3534, Freedomway, Lusaka', phone: '+260 97 000 0000' };
            }

            const { customer, amount, receiptNumber, paymentMethod, reference, notes } = data;

            // 🔥 ADDED: WHOLESALE receipts are issued by Griffins
            // Pharmaceuticals (wholesale_company_name), with the wholesale
            // logo and the customer's pending balance -- shown on the
            // receipt only. Retail receipts are left exactly as before.
            const isWholesale = !!data.isWholesale;
            let headerName = companySettings.company_name;
            let logoHtml = '';
            let pendingBalanceHtml = '';
            let receiptDateText = new Date().toLocaleString();
            if (isWholesale) {
                try {
                    const { data: wRow } = await supabaseClient
                        .from('company_settings')
                        .select('wholesale_company_name')
                        .eq('id', 1)
                        .maybeSingle();
                    headerName = (wRow && wRow.wholesale_company_name) || 'Griffins Pharmaceuticals';
                } catch (e) {
                    headerName = 'Griffins Pharmaceuticals';
                }
                logoHtml = `<img src="${window.location.origin}/assets/images/griffins-pharmaceuticals-logo.png" alt="" style="height:64px;display:block;margin:0 auto 6px;">`;
                if (data.receiptDate) {
                    const m = String(data.receiptDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
                    if (m) {
                        receiptDateText = new Date(+m[1], +m[2] - 1, +m[3])
                            .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
                    }
                }
                try {
                    // Same figure as the Wholesale list on this screen
                    // (opening balance + credit sales - all receipts).
                    const entry = calculateWholesaleReceivables().find(c =>
                        c.customer._customerId && c.customer._customerId === customer._customerId
                    );
                    if (entry) {
                        const bal = Math.max(0, entry.receivable || 0);
                        pendingBalanceHtml = `
                    <div class="bal"><div class="l">Pending Balance</div><div class="v ${bal > 0.01 ? '' : 'z'}">ZK${formatNumber(bal)}</div></div>`;
                    }
                } catch (e) {
                    console.warn('Could not compute pending balance for receipt:', e);
                }
            }
            // Retail receipts carry the Griffins Medicals Limited (retail) logo.
            if (!isWholesale) {
                logoHtml = `<img src="${window.location.origin}/assets/images/griffins-medicals-retail-logo.png" alt="" style="height:64px;display:block;margin:0 auto 6px;">`;
            }
            const printWindow = window.open('', '_blank', 'width=420,height=600,scrollbars=yes');
            if (!printWindow) { safeToast('Please allow popups', 'error'); return; }

            printWindow.document.write(`
                <!DOCTYPE html><html><head><title>Receipt - ${receiptNumber}</title>
                <style>
                    body{font-family:'Courier New',monospace;padding:20px;max-width:400px;margin:0 auto;background:white;}
                    .header{text-align:center;border-bottom:2px dashed #333;padding-bottom:10px;margin-bottom:15px;}
                    .header h2{margin:0;font-size:1.2rem;}
                    .header p{margin:3px 0;font-size:0.85rem;color:#475569;}
                    .receipt-info{margin-bottom:15px;font-size:0.85rem;}
                    .receipt-info div{padding:2px 0;}
                    .receipt-info .label{font-weight:600;display:inline-block;width:120px;}
                    .footer{text-align:center;margin-top:20px;padding-top:15px;border-top:2px dashed #333;font-size:0.8rem;color:#64748b;}
                    hr{border:1px dashed #e2e8f0;}
                    .amount-display{text-align:center;margin:15px 0;}
                    .amount-display .label{font-size:0.9rem;color:#475569;}
                    .amount-display .amount{font-size:2rem;font-weight:bold;color:#059669;margin:5px 0;}
                    .header h2{text-transform:uppercase;}
                    .bal{border:2px solid #333;padding:8px;text-align:center;margin:10px 0;}
                    .bal .l{font-size:0.85rem;color:#475569;}
                    .bal .v{font-size:1.4rem;font-weight:bold;color:#b91c1c;}
                    .bal .v.z{color:#059669;}
                </style></head>
                <body>
                    <div class="header">
                        ${logoHtml}
                        <h2>${headerName}</h2>
                        <p>${companySettings.address}</p>
                        <p>Phone: ${companySettings.phone}</p>
                    </div>
                    <div class="receipt-info">
                        <div><span class="label">Receipt #:</span> ${receiptNumber || 'N/A'}</div>
                        <div><span class="label">Date:</span> ${receiptDateText}</div>
                        <div><span class="label">Customer:</span> ${customer._displayName || 'N/A'}</div>
                        <div><span class="label">Phone:</span> ${customer._phone || 'N/A'}</div>
                        <div><span class="label">Payment Method:</span> ${paymentMethod || 'Cash'}</div>
                        ${reference ? `<div><span class="label">Reference:</span> ${reference}</div>` : ''}
                        ${notes ? `<div><span class="label">Notes:</span> ${notes}</div>` : ''}
                    </div>
                    <hr>
                    <div class="amount-display">
                        <div class="label">Amount Received</div>
                        <div class="amount">ZK${formatNumber(amount)}</div>
                    </div>${pendingBalanceHtml}
                    <hr>
                    <div class="footer"><p>Thank you for your payment!</p><p>This is a computer-generated receipt.</p></div>
                    <script>window.onload=function(){window.print();};<\/script>
                </body></html>
            `);
            printWindow.document.close();
            printWindow.focus();
        };
    
        // ============================================
        // CLOSE MODAL FUNCTIONS
        // ============================================
    
        window.closeRetailReceiptModal = function() {
            document.getElementById('retailReceiptModal').classList.remove('show');
        };
    
        window.closeWholesaleReceiptModal = function() {
            document.getElementById('wholesaleReceiptModal').classList.remove('show');
        };
    
        window.closeModal = function(modalId) {
            document.getElementById(modalId)?.classList.remove('show');
        };
    
        // ============================================
        // HELPER FUNCTIONS
        // ============================================
    
        async function createBadDebtWriteOff(saleId, amount, claimNumber) {
            const journalNumber = `WRITE-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
            const { data: journal } = await supabaseClient.from('journal_entries').insert([{
                entry_date: new Date().toISOString().split('T')[0],
                reference: `NHIMA-REJECT-${claimNumber}`,
                description: `NHIMA claim ${claimNumber} rejected. Write-off.`,
                journal_number: journalNumber,
                status: 'Posted'
            }]).select();
    
            if (journal) {
                await supabaseClient.from('journal_lines').insert([
                    { journal_entry_id: journal[0].id, account_code: '6900', debit: amount, credit: 0, description: 'Bad Debt Expense' },
                    { journal_entry_id: journal[0].id, account_code: '1200', debit: 0, credit: amount, description: 'Write-off AR' }
                ]);
            }
        }
    
        window.downloadNhimaTemplate = function() {
            const headers = ['ClaimNumber', 'NHIMANumber', 'PatientName', 'Amount', 'Status'];
            const csv = headers.join(',') + '\nNHIMA-CLAIM-001,12345,John Doe,500.00,ACCEPTED';
            const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'NHIMA_Settlement_Template.csv';
            a.click();
            URL.revokeObjectURL(url);
            safeToast('Template downloaded!', 'success');
        };
    
        // ============================================
        // NHIMA REPORT IMPORT & RECONCILIATION
        // ============================================
        // Ports the same logic used to build the one-off manual reconciliation
        // workbook (suffix-key claim matching against NHIMA's own weekly claim
        // report export) directly into the module, so this can be run
        // self-service any week without asking for it each time.

        function nhimaSuffixKey(cn) {
            const raw = String(cn == null ? '' : cn).trim();
            const parts = raw.split(/[-\s]+/).filter(Boolean);
            if (parts.length >= 2) return parts.slice(-2).join('-').toUpperCase();
            return raw.toUpperCase();
        }

        function loadScriptOnce(src) {
            return new Promise((resolve, reject) => {
                if (window.XLSX) { resolve(); return; }
                const existing = document.querySelector(`script[src="${src}"]`);
                if (existing) {
                    existing.addEventListener('load', () => resolve());
                    existing.addEventListener('error', () => reject(new Error('Failed to load ' + src)));
                    return;
                }
                const s = document.createElement('script');
                s.src = src;
                s.onload = () => resolve();
                s.onerror = () => reject(new Error('Failed to load ' + src));
                document.head.appendChild(s);
            });
        }

        async function ensureXLSXLibrary() {
            if (window.XLSX) return window.XLSX;
            await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
            if (!window.XLSX) throw new Error('XLSX library failed to load');
            return window.XLSX;
        }

        window.openNhimaReconcileModal = function() {
            const modal = document.getElementById('nhimaReconcileModal');
            if (!modal) return;
            const resultsEl = document.getElementById('nhimaReconcileResults');
            const statusEl = document.getElementById('nhimaReconcileStatus');
            if (resultsEl) resultsEl.style.display = 'none';
            if (statusEl) statusEl.style.display = 'none';
            const fileInput = document.getElementById('nhimaReconcileFile');
            if (fileInput) fileInput.value = '';
            const fromEl = document.getElementById('nhimaReconcileFromDate');
            const toEl = document.getElementById('nhimaReconcileToDate');
            if (fromEl) fromEl.value = '';
            if (toEl) toEl.value = '';
            modal.classList.add('show');
        };

        function parseNhimaReportRows(rows) {
            // Row 0: "ZM580826 GRIFFINS MEDICALS LIMITED" (title)
            // Row 1: "Weekly claim report"
            // Row 2: date range, e.g. "2026-08-30 - 2026-09-05"
            // Row 3: the real header row
            // Rows 4+: one row per claim LINE ITEM (CONS/SERV)
            const metaLine = (rows[2] || []).map(v => v == null ? '' : String(v)).join(' ');
            let startDate = null, endDate = null;
            const dateMatch = metaLine.match(/(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/);
            if (dateMatch) { startDate = dateMatch[1]; endDate = dateMatch[2]; }

            const header = rows[3] || [];
            const idx = {};
            header.forEach((h, i) => { if (h) idx[String(h).trim()] = i; });

            const dataRows = (rows.slice(4) || []).filter(r => r && r.some(v => v !== null && v !== undefined && v !== ''));

            const nhimaClaims = {};
            dataRows.forEach(r => {
                const cn = idx['Claim Number'] !== undefined ? r[idx['Claim Number']] : null;
                if (!cn) return;
                const key = nhimaSuffixKey(cn);
                if (!nhimaClaims[key]) {
                    nhimaClaims[key] = {
                        claimNumber: cn,
                        memberNumber: idx['Member Number'] !== undefined ? r[idx['Member Number']] : null,
                        treatmentDate: idx['Treatment Date'] !== undefined ? String(r[idx['Treatment Date']] || '').slice(0, 10) : null,
                        grossTotal: 0
                    };
                }
                const gross = idx['Gross Amount'] !== undefined ? (Number(r[idx['Gross Amount']]) || 0) : 0;
                nhimaClaims[key].grossTotal += gross;
            });

            return { nhimaClaims, startDate, endDate };
        }

        function buildOurNhimaClaims(startDate, endDate) {
            const inRange = (dateStr) => {
                if (!startDate || !endDate) return true;
                const d = String(dateStr || '').slice(0, 10);
                return d >= startDate && d <= endDate;
            };
            const ourSalesInWeek = (state.sales || []).filter(sale =>
                sale.client_sub_type === 'NHIMA' &&
                sale.claim_number && String(sale.claim_number).trim() !== '' &&
                !sale.is_quotation &&
                inRange(sale.created_at)
            );
            const ourClaims = {};
            ourSalesInWeek.forEach(sale => {
                const key = nhimaSuffixKey(sale.claim_number);
                ourClaims[key] = {
                    claimNumber: sale.claim_number,
                    saleId: sale.id,
                    memberNumber: sale.customer_data?.nhima_number || 'N/A',
                    customerName: sale.customer_data?.full_name || 'Unknown',
                    saleDate: String(sale.created_at || '').slice(0, 10),
                    grandTotal: sale.grand_total || 0
                };
            });
            return { ourClaims, ourSalesInWeek };
        }

        function renderNhimaReconcileResults(result) {
            const resultsEl = document.getElementById('nhimaReconcileResults');
            if (!resultsEl) return;

            const metaEl = document.getElementById('nhimaReconcileMeta');
            if (metaEl) {
                if (result.startDate && result.endDate) {
                    const modeLabel = result.isManualRange ? 'Custom period (manually set)' : 'Period (auto-detected from file)';
                    let html = `<strong>${modeLabel}:</strong> ${result.startDate} to ${result.endDate}`;
                    if (result.isManualRange && result.detectedStartDate && result.detectedEndDate) {
                        html += ` <span style="color:#94a3b8;">(the file itself states ${result.detectedStartDate} to ${result.detectedEndDate})</span>`;
                    } else if (result.isManualRange) {
                        html += ` <span style="color:#94a3b8;">(the file didn't state a period)</span>`;
                    }
                    metaEl.innerHTML = html;
                } else {
                    metaEl.innerHTML = `<strong>Period:</strong> could not be read from the file and no From/To dates were set -- compared against all NHIMA sales currently in our system.`;
                }
            }

            const matchedCountEl = document.getElementById('reconMatchedCount');
            const onlyNhimaCountEl = document.getElementById('reconOnlyNhimaCount');
            const onlyOursCountEl = document.getElementById('reconOnlyOursCount');
            const mismatchCountEl = document.getElementById('reconMismatchCount');
            if (matchedCountEl) matchedCountEl.textContent = result.matchedKeys.length;
            if (onlyNhimaCountEl) onlyNhimaCountEl.textContent = result.onlyNhimaList.length;
            if (onlyOursCountEl) onlyOursCountEl.textContent = result.onlyOursList.length;
            if (mismatchCountEl) mismatchCountEl.textContent = result.mismatches.length;

            const onlyNhimaBody = document.getElementById('reconOnlyNhimaBody');
            if (onlyNhimaBody) {
                onlyNhimaBody.innerHTML = result.onlyNhimaList.length ? result.onlyNhimaList.map(c => `
                    <tr>
                        <td>${c.claimNumber || '-'}</td>
                        <td>${c.memberNumber || '-'}</td>
                        <td>${c.treatmentDate || '-'}</td>
                        <td style="text-align:right;">${formatNumber(c.grossTotal)}</td>
                    </tr>
                `).join('') : '<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:16px;">None -- every claim on the report was found in our system</td></tr>';
            }

            const onlyOursBody = document.getElementById('reconOnlyOursBody');
            if (onlyOursBody) {
                onlyOursBody.innerHTML = result.onlyOursList.length ? result.onlyOursList.map(s => `
                    <tr>
                        <td>${s.claimNumber || '-'}</td>
                        <td>${s.memberNumber || '-'}</td>
                        <td>${s.saleDate || '-'}</td>
                        <td>${s.customerName || '-'}</td>
                        <td style="text-align:right;">${formatNumber(s.grandTotal)}</td>
                    </tr>
                `).join('') : '<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:16px;">None -- every one of our claims for this week was found on the report</td></tr>';
            }

            const mismatchBody = document.getElementById('reconMismatchBody');
            if (mismatchBody) {
                mismatchBody.innerHTML = result.mismatches.length ? result.mismatches.map(m => `
                    <tr>
                        <td>${m.claimNumberNhima || '-'}</td>
                        <td>${m.claimNumberOurs || '-'}</td>
                        <td>${m.customerName || '-'}</td>
                        <td style="text-align:right;">${formatNumber(m.nhimaGross)}</td>
                        <td style="text-align:right;">${formatNumber(m.ourTotal)}</td>
                        <td style="text-align:right;color:${m.difference < 0 ? '#dc2626' : '#0f172a'};">${formatNumber(m.difference)}</td>
                    </tr>
                `).join('') : '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:16px;">No amount differences over ZK0.50</td></tr>';
            }

            resultsEl.style.display = 'block';
        }

        window.runNhimaReconciliation = async function() {
            const fileInput = document.getElementById('nhimaReconcileFile');
            const file = fileInput && fileInput.files && fileInput.files[0];
            if (!file) { safeToast('Please choose the NHIMA report file first', 'warning'); return; }

            const statusEl = document.getElementById('nhimaReconcileStatus');
            const resultsEl = document.getElementById('nhimaReconcileResults');
            const runBtn = document.getElementById('runNhimaReconcileBtn');
            if (statusEl) statusEl.style.display = 'block';
            if (resultsEl) resultsEl.style.display = 'none';
            if (runBtn) runBtn.disabled = true;

            try {
                await ensureXLSXLibrary();

                const arrayBuffer = await file.arrayBuffer();
                const wb = XLSX.read(arrayBuffer, { type: 'array' });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });

                const { nhimaClaims, startDate: detectedStartDate, endDate: detectedEndDate } = parseNhimaReportRows(rows);

                // Manual From/To override -- lets the user compare against any custom
                // period (weekly, monthly, or otherwise) instead of relying on the
                // date range auto-detected from the file's own metadata row.
                const fromEl = document.getElementById('nhimaReconcileFromDate');
                const toEl = document.getElementById('nhimaReconcileToDate');
                const manualFrom = fromEl && fromEl.value ? fromEl.value : null;
                const manualTo = toEl && toEl.value ? toEl.value : null;
                const isManualRange = !!(manualFrom && manualTo);

                const startDate = isManualRange ? manualFrom : detectedStartDate;
                const endDate = isManualRange ? manualTo : detectedEndDate;

                const { ourClaims, ourSalesInWeek } = buildOurNhimaClaims(startDate, endDate);

                const nhimaKeys = Object.keys(nhimaClaims);
                const ourKeys = Object.keys(ourClaims);
                const nhimaKeySet = new Set(nhimaKeys);
                const ourKeySet = new Set(ourKeys);

                const matchedKeys = nhimaKeys.filter(k => ourKeySet.has(k));
                const onlyNhimaKeys = nhimaKeys.filter(k => !ourKeySet.has(k));
                const onlyOursKeys = ourKeys.filter(k => !nhimaKeySet.has(k));

                const mismatches = [];
                matchedKeys.forEach(k => {
                    const nc = nhimaClaims[k], oc = ourClaims[k];
                    const diff = Math.round((nc.grossTotal - Number(oc.grandTotal)) * 100) / 100;
                    if (Math.abs(diff) > 0.5) {
                        mismatches.push({
                            claimNumberNhima: nc.claimNumber,
                            claimNumberOurs: oc.claimNumber,
                            memberNumber: nc.memberNumber,
                            customerName: oc.customerName,
                            nhimaGross: Math.round(nc.grossTotal * 100) / 100,
                            ourTotal: Math.round(Number(oc.grandTotal) * 100) / 100,
                            difference: diff
                        });
                    }
                });
                mismatches.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));

                const onlyNhimaList = onlyNhimaKeys.map(k => nhimaClaims[k])
                    .sort((a, b) => (a.treatmentDate || '').localeCompare(b.treatmentDate || ''));
                const onlyOursList = onlyOursKeys.map(k => ourClaims[k])
                    .sort((a, b) => (a.saleDate || '').localeCompare(b.saleDate || ''));

                state.nhimaReconcile = {
                    startDate, endDate, isManualRange,
                    detectedStartDate, detectedEndDate,
                    nhimaClaims, ourClaims, ourSalesInWeek,
                    matchedKeys, onlyNhimaList, onlyOursList, mismatches
                };

                renderNhimaReconcileResults(state.nhimaReconcile);
                safeToast('Comparison complete', 'success');
            } catch (err) {
                console.error('NHIMA reconciliation failed:', err);
                safeToast('Could not process that file: ' + (err.message || err), 'error');
            } finally {
                if (statusEl) statusEl.style.display = 'none';
                if (runBtn) runBtn.disabled = false;
            }
        };

        window.downloadNhimaReconciliationReport = async function() {
            const result = state.nhimaReconcile;
            if (!result) { safeToast('Run a comparison first', 'warning'); return; }

            try {
                await ensureXLSXLibrary();

                const wb = XLSX.utils.book_new();
                const label = (result.startDate && result.endDate) ? `${result.startDate}_to_${result.endDate}` : 'report';

                // Sheet 1: Our NHIMA sales, line-item detail (mirrors NHIMA's own report structure)
                const lineHeaders = ['Claim Number (our system)', 'Sale ID', 'Member Number', 'Customer Name', 'Sale Date',
                    'Product/Description', 'Batch Number', 'Qty', 'Rate', 'Line Total', 'Status'];
                const lineRows = [lineHeaders];
                (result.ourSalesInWeek || []).forEach(sale => {
                    const items = Array.isArray(sale.items) ? sale.items : [];
                    if (items.length === 0) {
                        lineRows.push([sale.claim_number, sale.id, sale.customer_data?.nhima_number || 'N/A',
                            sale.customer_data?.full_name || 'Unknown', String(sale.created_at || '').slice(0, 10),
                            '', '', '', '', sale.grand_total || 0, sale.status || '']);
                    } else {
                        items.forEach(item => {
                            lineRows.push([
                                sale.claim_number, sale.id, sale.customer_data?.nhima_number || 'N/A',
                                sale.customer_data?.full_name || 'Unknown', String(sale.created_at || '').slice(0, 10),
                                item.product_name || '', item.batch_number || '', item.qty || 0,
                                item.rate || 0, item.total || 0, sale.status || ''
                            ]);
                        });
                    }
                });
                const ws1 = XLSX.utils.aoa_to_sheet(lineRows);
                XLSX.utils.book_append_sheet(wb, ws1, 'Our NHIMA Report');

                // Sheet 2: Reconciliation Summary
                const totalNhimaGross = Object.values(result.nhimaClaims).reduce((sum, c) => sum + c.grossTotal, 0);
                const totalOurs = (result.ourSalesInWeek || []).reduce((sum, s) => sum + (Number(s.grand_total) || 0), 0);
                const summaryRows = [
                    ['NHIMA Weekly Claim Report vs Our System -- Reconciliation'],
                    [(result.startDate && result.endDate) ? `Report week: ${result.startDate} to ${result.endDate}` : 'Report week: could not be read from the file'],
                    [],
                    ['Metric', 'Value'],
                    ['Unique claims on NHIMA\'s report', Object.keys(result.nhimaClaims).length],
                    ['Unique claims recorded in our system (this week)', Object.keys(result.ourClaims).length],
                    ['Matched claims (same claim number, allowing for leading-code differences)', result.matchedKeys.length],
                    ['On NHIMA\'s report but not found in our system', result.onlyNhimaList.length],
                    ['In our system but not matched to NHIMA\'s report', result.onlyOursList.length],
                    ['Matched claims where the amount differs by more than K0.50', result.mismatches.length],
                    ['Total Gross on NHIMA\'s report (K)', Math.round(totalNhimaGross * 100) / 100],
                    ['Total of our NHIMA sales for the week (K)', Math.round(totalOurs * 100) / 100],
                    [],
                    ['Note', 'If "In our system only" is high, check whether our claim_number field holds a short numeric portal reference instead of NHIMA\'s final claim number -- cross-check by member number, date and amount before assuming a claim is genuinely missing.']
                ];
                const ws2 = XLSX.utils.aoa_to_sheet(summaryRows);
                XLSX.utils.book_append_sheet(wb, ws2, 'Reconciliation Summary');

                // Sheet 3: On NHIMA report only
                const s3Rows = [['Claim Number (NHIMA)', 'Member Number', 'Treatment Date', 'Gross Amount (K)']];
                result.onlyNhimaList.forEach(c => s3Rows.push([c.claimNumber, c.memberNumber, c.treatmentDate, Math.round(c.grossTotal * 100) / 100]));
                const ws3 = XLSX.utils.aoa_to_sheet(s3Rows);
                XLSX.utils.book_append_sheet(wb, ws3, 'On NHIMA report only');

                // Sheet 4: In our system only
                const s4Rows = [['Claim Number (ours)', 'Sale ID', 'Member Number', 'Sale Date', 'Amount (K)', 'Customer Name']];
                result.onlyOursList.forEach(s => s4Rows.push([s.claimNumber, s.saleId, s.memberNumber, s.saleDate, Math.round(Number(s.grandTotal) * 100) / 100, s.customerName]));
                const ws4 = XLSX.utils.aoa_to_sheet(s4Rows);
                XLSX.utils.book_append_sheet(wb, ws4, 'In our system only');

                // Sheet 5: Amount Mismatches
                const s5Rows = [['Claim Number (NHIMA)', 'Claim Number (ours)', 'Member Number', 'Customer Name', 'NHIMA Gross (K)', 'Our Total (K)', 'Difference (K)']];
                result.mismatches.forEach(m => s5Rows.push([m.claimNumberNhima, m.claimNumberOurs, m.memberNumber, m.customerName, m.nhimaGross, m.ourTotal, m.difference]));
                const ws5 = XLSX.utils.aoa_to_sheet(s5Rows);
                XLSX.utils.book_append_sheet(wb, ws5, 'Amount Mismatches');

                XLSX.writeFile(wb, `NHIMA_Reconciliation_${label}.xlsx`);
                safeToast('Report downloaded', 'success');
            } catch (err) {
                console.error('Failed to build reconciliation report:', err);
                safeToast('Could not build the report: ' + (err.message || err), 'error');
            }
        };

        window.refreshReceivableList = async function() {
            await loadCustomers();
            await loadReceipts();
            await loadSales();
            await loadCustomerReceiptInvoices();
            await loadNhimaOpeningBalance();
            renderAllTables();
        };

        // ============================================
        // INITIALIZE
        // ============================================
        await ensureChartOfAccounts();
        await loadCustomers();
        await loadReceipts();
        await loadSales();
        await loadCustomerReceiptInvoices();
        await loadNhimaOpeningBalance();
        renderAllTables();
        setupCollapsibleReceivableSections();

        window._receivablesInitLock = false;
        console.log("✅ Receivables module initialized!");
    };
    
    // ============================================
    // START THE MODULE
    // ============================================
    window.initReceivablePage();
    
    })();