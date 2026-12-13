// ============================================
// RETAIL POS LOGIC - WITH ACCOUNTING INTEGRATION (CLEANED)
// ============================================

(async function initRetailPos() {
    console.log("Retail POS initializing...");

    // 🔥 FIX (v2): guard against wiring up listeners twice on the SAME DOM
    // node — e.g. this script tag getting injected/run twice back-to-back
    // without the DOM changing in between. This is scoped to the actual
    // #retailPosContainer element (via a data attribute), NOT to `window`.
    // A window-level flag is wrong here: if your app re-injects retail.html
    // (fresh DOM) every time the POS screen is opened, a window-level flag
    // stays `true` forever after the first visit and silently blocks EVERY
    // later init — the screen renders but nothing responds, because no
    // listeners ever get attached to the new DOM. Scoping to the element
    // itself means a genuinely fresh container (new DOM node) always gets
    // initialized, while a true double-run on the same still-in-page
    // container gets skipped.
    const __posContainer = document.getElementById('retailPosContainer');
    if (__posContainer) {
        if (__posContainer.dataset.posInitialized === 'true') {
            console.warn("⚠️ Retail POS already initialized for this container — skipping duplicate init.");
            return;
        }
        __posContainer.dataset.posInitialized = 'true';
    }

    if (typeof supabaseClient === 'undefined') {
        console.error("❌ supabaseClient is not defined.");
        return;
    }

    // 🔥 CHANGED: previously called a shared window-level getCompanySettings()
    // (assets/js/shared-company-settings.js) -- that file is no longer part
    // of the site, so calling it threw "getCompanySettings is not defined"
    // and aborted this entire module's init before anything below it (item
    // search, dropdowns, save/print, everything) ever ran. Self-contained
    // now: reads the same single `company_settings` row directly, with a
    // hardcoded fallback if that fails for any reason, so this file has no
    // dependency on any other script existing on the page.
    const companySettings = await (async function loadCompanySettingsInline() {
        const fallback = {
            company_name: 'GRIFFINS MEDICALS LIMITED',
            address: 'Plot 3534, Freedomway, Lusaka',
            phone: '+260 97 000 0000',
            zamra_number: 'ZAMRA-123456',
            invoice_prefix: 'GRI',
            quotation_prefix: 'QGR',
            // 🔥 ADDED: Retail's own Invoicing Settings profile (Admin >
            // Invoicing Settings > "Retail Invoicing") -- a separate company
            // name, ZAMRA/TPIN numbers and phone from the generic/legacy
            // fields above (those stay in use for Purchase Orders / Donation
            // / Write-off documents only -- see admin-view.js's fieldMap
            // comment), plus a per-client-type invoice prefix (NHIMA /
            // Regular / Online / Staff -- previously only one flat
            // invoice_prefix was ever used, ignoring these) and a
            // configurable footer message. Mirrors the equivalent
            // wholesale_* handling already done in wholesale/index.js.
            retail_company_name: '',
            retail_zamra_number: '',
            retail_tpin_number: '',
            retail_phone: '',
            retail_prefix_nhima: '',
            retail_prefix_regular: '',
            retail_prefix_online: '',
            retail_prefix_staff: '',
            retail_footer_message: '',
            // 🔥 ADDED: the dynamic pricing settings, replacing the old
            // per-product retail_regular_percent / retail_online_percent /
            // retail_staff_percent fields that had to be typed in by hand
            // for every single product. Staff is a flat global rate;
            // Regular and Online are the two ends of an exponential
            // markup curve keyed to cost (see computeExponentialMarkupPercent()
            // below) -- these numbers ARE the curve. NHIMA is unaffected --
            // it keeps using each product's manually-entered nhima_price_fixed.
            retail_staff_markup_percent: 10,
            retail_regular_markup_max_percent: 60,
            retail_regular_markup_min_percent: 30,
            retail_online_markup_max_percent: 100,
            retail_online_markup_min_percent: 40,
            markup_cost_min: 1,
            markup_cost_max: 600
        };
        try {
            const { data, error } = await supabaseClient
                .from('company_settings')
                .select(`company_name, address, phone, zamra_number, invoice_prefix, quotation_prefix,
                    retail_company_name, retail_zamra_number, retail_tpin_number, retail_phone,
                    retail_prefix_nhima, retail_prefix_regular, retail_prefix_online, retail_prefix_staff,
                    retail_footer_message,
                    retail_staff_markup_percent, retail_regular_markup_max_percent, retail_regular_markup_min_percent,
                    retail_online_markup_max_percent, retail_online_markup_min_percent, markup_cost_min, markup_cost_max`)
                .eq('id', 1)
                .maybeSingle();
            if (error || !data) return fallback;
            return {
                company_name: data.company_name || fallback.company_name,
                address: data.address || fallback.address,
                phone: data.phone || fallback.phone,
                zamra_number: data.zamra_number || fallback.zamra_number,
                invoice_prefix: data.invoice_prefix || fallback.invoice_prefix,
                quotation_prefix: data.quotation_prefix || fallback.quotation_prefix,
                // Retail-specific overrides -- each falls back to the
                // generic/legacy equivalent (never to a blank field on the
                // printed invoice), same pattern as wholesale/index.js.
                retail_company_name: data.retail_company_name || data.company_name || fallback.company_name,
                retail_zamra_number: data.retail_zamra_number || data.zamra_number || fallback.zamra_number,
                retail_tpin_number: data.retail_tpin_number || '',
                retail_phone: data.retail_phone || data.phone || fallback.phone,
                retail_prefix_nhima: data.retail_prefix_nhima || data.invoice_prefix || fallback.invoice_prefix,
                retail_prefix_regular: data.retail_prefix_regular || data.invoice_prefix || fallback.invoice_prefix,
                retail_prefix_online: data.retail_prefix_online || data.invoice_prefix || fallback.invoice_prefix,
                retail_prefix_staff: data.retail_prefix_staff || data.invoice_prefix || fallback.invoice_prefix,
                retail_footer_message: data.retail_footer_message || '',
                retail_staff_markup_percent: data.retail_staff_markup_percent ?? fallback.retail_staff_markup_percent,
                retail_regular_markup_max_percent: data.retail_regular_markup_max_percent ?? fallback.retail_regular_markup_max_percent,
                retail_regular_markup_min_percent: data.retail_regular_markup_min_percent ?? fallback.retail_regular_markup_min_percent,
                retail_online_markup_max_percent: data.retail_online_markup_max_percent ?? fallback.retail_online_markup_max_percent,
                retail_online_markup_min_percent: data.retail_online_markup_min_percent ?? fallback.retail_online_markup_min_percent,
                markup_cost_min: data.markup_cost_min ?? fallback.markup_cost_min,
                markup_cost_max: data.markup_cost_max ?? fallback.markup_cost_max
            };
        } catch (e) {
            console.warn('Could not load company_settings, using defaults:', e);
            return fallback;
        }
    })();

    // 🔥 ADDED: picks the right invoice-number prefix for whichever client
    // sub-type is currently on the form -- Admin now configures NHIMA /
    // Regular / Online / Staff retail customers with DIFFERENT prefixes
    // (retail_prefix_nhima/regular/online/staff), where before every
    // retail sale used the same single invoice_prefix regardless of
    // client sub-type. Mirrors getWholesalePrefix() in wholesale/index.js.
    // Quotations keep using the separate flat quotation_prefix below --
    // there's no per-client-type quotation prefix field in Admin, and
    // retail quotations are only ever REGULAR/ONLINE/STAFF (never NHIMA,
    // which doesn't quote at all -- see the stock-check comment further
    // down), so collapsing that to one prefix is intentional, not an
    // oversight.
    function getRetailPrefix(subType) {
        switch (subType) {
            case 'NHIMA': return companySettings.retail_prefix_nhima;
            case 'ONLINE': return companySettings.retail_prefix_online;
            case 'STAFF': return companySettings.retail_prefix_staff;
            case 'REGULAR':
            default: return companySettings.retail_prefix_regular;
        }
    }

    // 🔥 MOVED UP from its old spot further down this file (just above the
    // client-type button wiring) -- generateNextSaleId() now reads this at
    // INIT TIME (see "INITIALIZE INVOICE" below, which runs synchronously
    // right after this point), and `let` bindings are in the temporal dead
    // zone until the line that declares them actually runs. Declaring it
    // down where the client-type buttons are wired (as before) meant that
    // very first generateNextSaleId() call threw "Cannot access
    // 'currentClientType' before initialization" the moment this function
    // started reading it, aborting POS init entirely. Declared here instead
    // -- well before any code that reads it -- so the same binding is still
    // in scope for the client-type button handlers further down.
    let currentClientType = 'NHIMA';

    // 🔥 ADDED: the exponential markup curve itself. Interpolates
    // GEOMETRICALLY (constant multiplicative step per unit of cost, not a
    // constant additive step) between maxPct at costMin and minPct at
    // costMax -- this is what makes the reduction "exponential" rather
    // than a straight line, and keeps it smooth/gradual rather than a
    // drastic drop, exactly as asked. Cost below costMin is clamped to
    // maxPct; cost at or above costMax is clamped to minPct. `cost` here
    // is the PACK cost (cost per unit * pack size), matching the order
    // described: cost per unit * pack size, THEN apply the %.
    function computeExponentialMarkupPercent(cost, maxPct, minPct, costMin, costMax) {
        if (!(costMax > costMin) || maxPct <= 0 || minPct <= 0) return maxPct;
        const clampedCost = Math.min(Math.max(cost, costMin), costMax);
        const t = (clampedCost - costMin) / (costMax - costMin);
        return maxPct * Math.pow(minPct / maxPct, t);
    }

    // ADDED: "clean" prices for REGULAR retail. The pack price (cost per pack plus
    // the markup) is rounded to a tidy figure, with a finer step for cheaper packs
    // so a small price never collapses to 0:
    //   under K10  -> nearest K0.50 (never below K0.50)
    //   K10-K50    -> nearest K1
    //   K50-K100   -> nearest K5
    //   K100-K1000 -> nearest K10
    //   K1000+     -> nearest K50
    // Safety: the rounded price is never allowed below cost + 25%; if rounding
    // down would do that it rounds UP instead. To change the steps, edit the
    // table below (same table is used in Retail POS, Quick Sale, CRM quick sale
    // and the Pricing page).
    const REGULAR_PRICE_STEPS = [
        { below: 10, step: 0.5 },
        { below: 50, step: 1 },
        { below: 100, step: 5 },
        { below: 1000, step: 10 },
        { below: Infinity, step: 50 }
    ];
    const REGULAR_MIN_MARGIN = 0.25;
    function roundRegularPackPrice(price, costPerPack) {
        price = Number(price) || 0;
        if (!(price > 0)) return price;
        const tier = REGULAR_PRICE_STEPS.find(t => price < t.below);
        const step = tier.step;
        let rounded = Math.round(price / step) * step;
        const floor = (Number(costPerPack) || 0) * (1 + REGULAR_MIN_MARGIN);
        if (rounded < floor) rounded = Math.ceil(price / step) * step;
        if (rounded < step) rounded = step;
        return Math.round(rounded * 100) / 100;
    }

    // 🔥 FIX: tracks the `sales.id` (database UUID) of the invoice currently
    // loaded for in-place editing via the search modal's "Edit" button. Save
    // previously ALWAYS inserted a new `sales` row -- even when editing an
    // existing invoice -- so a re-save minted a brand-new sale_id (catching
    // the resulting unique-constraint error and retrying with a fresh one),
    // leaving the original row orphaned, deducting stock a second time, and
    // posting a second set of accounting entries for the same real-world
    // transaction. See saveTransaction()'s `editingSaleDbId` branch below.
    // null = a normal new sale; set = update this existing row instead.
    // Declared up here (not lower down with currentSaleData/lastSavedSaleData)
    // because generateNextSaleId() -- which reads it -- is already called
    // during page init below, before execution would otherwise have reached
    // a lower declaration; a `let` accessed before its own declaration line
    // throws, it isn't just `undefined`.
    let editingSaleDbId = null;

    // 🔥 ADDED: in-memory copy of every product (id, product_name,
    // generic_name), built once by loadProductDropdowns() and reused by
    // the new item-search box (see renderSearchResults() further down) so
    // typing doesn't need a network round trip per keystroke. The hidden
    // .retail-pos-item <select> is still populated from the same data --
    // this is purely an extra index for filtering/display.
    let productCatalog = [];
    // Edit-reliability fix: ONE shared in-flight load of the product list, and a
    // helper that refills a product <select> WITHOUT wiping the item already
    // chosen on that row. (Before, any late-finishing product-list load replaced
    // every dropdown's options and silently cleared items that Edit had just
    // filled in -- which is why Edit sometimes showed the whole invoice, one or
    // two items, or nothing at all.)
    let productCatalogPromise = null;
    function setProductOptionsKeepingValue(select, optionsHtml) {
        if (!select) return;
        const keepValue = select.value;
        const keepText = select.selectedIndex >= 0 ? (select.options[select.selectedIndex]?.text || '') : '';
        select.innerHTML = `<option value="">Select Item</option>` + optionsHtml;
        if (keepValue) {
            if (!Array.from(select.options).some(o => o.value === keepValue)) {
                const o = document.createElement('option');
                o.value = keepValue;
                o.textContent = keepText || 'Unknown item';
                select.appendChild(o);
            }
            select.value = keepValue;
        }
    }
    function ensureProductCatalog() {
        if (productCatalog.length) return Promise.resolve();
        if (!productCatalogPromise) {
            productCatalogPromise = loadProductDropdowns().finally(() => { productCatalogPromise = null; });
        }
        return productCatalogPromise;
    }

    // ============================================
    // DOM REFERENCES
    // ============================================
    const posTableBody = document.getElementById('retailPosTableBody');
    const clientBtns = document.querySelectorAll('.retail-client-btn');
    const nhimaFields = document.getElementById('retailNhimaFields');
    const regularFields = document.getElementById('retailRegularFields');
    const paymentSelect = document.getElementById('retailPaymentType');
    const nhimaSelect = document.getElementById('retailNhimaNumber');
    const phoneSelect = document.getElementById('retailRegPhone');
    const paymentType = document.getElementById('retailPaymentType');
    const paymentNoteBox = document.getElementById('retailPaymentNoteBox');
    const addNhimaBtn = document.getElementById('addNhimaBtn');
    const addPhoneBtn = document.getElementById('addPhoneBtn');
    const saveBtn = document.getElementById('saveTransactionBtn');
    const quoteBtn = document.getElementById('makeQuotationBtn');
    const clearBtn = document.getElementById('clearSaleBtn');
    const invoiceNumber = document.getElementById('invoiceNumber');
    const invoiceDateTime = document.getElementById('invoiceDateTime');

    const toggleHistoryBtn = document.getElementById('toggleHistoryBtn');
    const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
    const historyToggleIcon = document.getElementById('historyToggleIcon');
    const clientHistoryContainer = document.getElementById('clientHistoryContainer');
    const viewAllHistoryBtn = document.getElementById('viewAllHistoryBtn');
    const historyBadge = document.getElementById('historyBadge');
    const closeHistoryBtn = document.getElementById('closeHistoryBtn');

    // 🔥 FIX: these point at elements that are injected further down (Add Contact
    // modal, View Items modal, Print modal). They are declared with `let` here and
    // re-queried right after the injection block below, once the elements actually
    // exist in the DOM. Previously these were `const` + queried too early, so they
    // stayed `null` forever and the Add Contact modal / View Items close buttons
    // silently did nothing (or threw).
    let modal, closeBtn, cancelBtn, modalTitle, modalFields, retailContactType, contactForm, retailSaveContactBtn;
    let retailPrintModal, viewModal;

    // ============================================
    // TOGGLE FUNCTIONS
    // ============================================
    let historyVisible = false;

    if (toggleHistoryBtn && clientHistoryContainer) {
        toggleHistoryBtn.addEventListener('click', function () {
            historyVisible = !historyVisible;
            clientHistoryContainer.style.display = historyVisible ? 'block' : 'none';
            if (historyToggleIcon) {
                historyToggleIcon.className = historyVisible ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down';
            }
        });
    }

    if (closeHistoryBtn) {
        closeHistoryBtn.addEventListener('click', function () {
            if (toggleHistoryBtn) toggleHistoryBtn.click();
        });
    }

    // 🔥 ADDED: "+ Add Item" button in the redesigned Items card header --
    // manually appends a blank row on demand.
    const retailAddItemBtn = document.getElementById('retailAddItemBtn');
    if (retailAddItemBtn) {
        retailAddItemBtn.addEventListener('click', function () {
            addPOSRow();
        });
    }

    if (toggleSidebarBtn) {
        // 🔥 FIX: previously looked up a `#appRoot` element that doesn't
        // exist anywhere in the page, so this button silently did
        // nothing. Toggles a class on <body> instead (see style.css),
        // which hides the sidebar and lets the workspace expand.
        toggleSidebarBtn.addEventListener('click', function () {
            document.body.classList.toggle('layout-fullscreen');
        });
    }

    // 🔥 FIX: `document` itself is never destroyed when the POS screen is
    // re-opened in an SPA — only #retailPosContainer's contents are. If we
    // attached this on every init it would stack (2nd visit = 2 handlers,
    // 3rd = 3, etc.), and it would also close over the *first* load's
    // `toggleHistoryBtn` — a node that no longer exists in the page after a
    // re-render. So: look the button up live (always current), and only
    // attach this listener the first time this script ever runs on the page.
    if (!window.__retailPosDocListenersAttached) {
        document.addEventListener('keydown', function (e) {
            if (e.ctrlKey && e.key === 'h') {
                e.preventDefault();
                const btn = document.getElementById('toggleHistoryBtn');
                if (btn) btn.click();
            }
        });
    }

    // ============================================
    // 🔥 ADDED: current user's role -- needed to gate the Delete button
    // in search results to Admin only. Fetched once and cached; runs in
    // the background so it doesn't block anything else from loading.
    // ============================================
    let currentUserRole = null;
    (async function fetchCurrentUserRole() {
        try {
            const { data: { session } } = await supabaseClient.auth.getSession();
            if (!session) return;
            const { data: profile } = await supabaseClient
                .from('user_profiles')
                .select('role')
                .eq('id', session.user.id)
                .maybeSingle();
            currentUserRole = profile?.role || null;
        } catch (e) {
            console.warn("Could not fetch current user role:", e);
        }
    })();

    // ============================================
    // INITIALIZE INVOICE
    // ============================================
    generateNextSaleId();
    updateDateTime();
    setInterval(updateDateTime, 60000);

    // ============================================
    // LOAD DROPDOWNS
    // ============================================
    // 🔥 FIX: this is the actual root cause of "opens but nothing responds."
    // Everything below this point in the file — client type buttons, the
    // NHIMA/phone dropdown change handlers, Add NHIMA/Add Phone buttons, the
    // contact form, EVERY listener on the item table (select item, select
    // batch, quantity), Save/Quote/Reset, and even the code that injects the
    // three modals into the page — is written further down in this same
    // sequential async function. Awaiting these three calls here means NONE
    // of that setup can run until all three finish. If any of them is slow,
    // stalls, or never settles (e.g. supabaseClient not fully ready yet,
    // a network hiccup, an RLS policy silently hanging a query), the whole
    // screen stays completely dead — it looks rendered but nothing you
    // click, type into, or select does anything, on every single visit.
    //
    // Fix: fire these off WITHOUT awaiting them here, so the rest of this
    // function (all the listener/modal wiring) runs immediately regardless
    // of how long — or whether — these finish. The dropdowns themselves
    // just populate a little after the page becomes interactive instead of
    // gating interactivity on them.
    Promise.all([
        loadProductDropdowns(),
        loadNhimaDropdown(),
        loadPhoneDropdown()
    ]).catch(e => console.warn("Could not load dropdowns initially:", e));

    // ============================================
    // INJECT TOAST STYLES (if not exists)
    // ============================================
    if (!document.getElementById('customToastStyles')) {
        const style = document.createElement('style');
        style.id = 'customToastStyles';
        style.textContent = `
            @keyframes slideIn {
                from { transform: translateX(100%); opacity: 0; }
                to { transform: translateX(0); opacity: 1; }
            }
            @keyframes slideOut {
                from { transform: translateX(0); opacity: 1; }
                to { transform: translateX(100%); opacity: 0; }
            }
        `;
        document.head.appendChild(style);
    }

    // ============================================
    // INJECT MODALS & STYLES (Only if not exists)
    // ============================================

    // 1. Add Contact Modal
    if (!document.getElementById('retailAddContactModal')) {
        const modalHTML = `
        <div id="retailAddContactModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(15, 23, 42, 0.6); backdrop-filter: blur(4px); z-index: 1000; justify-content: center; align-items: center;">
            <div class="modal-content-box" style="background: white; padding: 30px; border-radius: 12px; width: 90%; max-width: 500px; box-shadow: 0 20px 50px rgba(0,0,0,0.5);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 15px;">
                    <h3 id="retailAddModalTitle" style="margin: 0;"><i class="fa-solid fa-user-plus" style="color: #2563eb;"></i> Add New Contact</h3>
                    <button id="retailCloseModalBtn" type="button" style="background: none; border: none; font-size: 1.5rem; cursor: pointer; color: #64748b;">&times;</button>
                </div>
                <form id="retailAddContactForm">
                    <input type="hidden" id="retailContactType" value="">
                    <div id="retailModalDynamicFields"></div>
                    <div style="margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end; border-top: 1px solid #e2e8f0; padding-top: 20px;">
                        <button type="button" id="retailCancelModalBtn" style="background: white; border: 1px solid #e2e8f0; padding: 10px 25px; border-radius: 6px; cursor: pointer;">Cancel</button>
                        <button type="submit" id="retailSaveContactBtn" style="background: #2563eb; color: white; border: none; padding: 10px 25px; border-radius: 6px; cursor: pointer;">
                            <i class="fa-solid fa-floppy-disk"></i> Save
                        </button>
                    </div>
                </form>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHTML);
    }

    // 2. View Items Modal
    // 🔥 FIX: this is ALWAYS opened via the "View" button inside the Search
    // Invoices modal (viewSaleDetail() -> showViewItemsModal()), and
    // clicking View never closes that Search modal underneath it -- both
    // stay open at once, one on top of the other. With BOTH modals at the
    // same z-index:1000, CSS stacking ties break by DOM order, and the
    // Search modal (injected further down, around line ~392) sits later
    // in the DOM than this one -- so the Search modal's own full-screen
    // backdrop and click-outside-to-close handler ended up stacking ON
    // TOP of this modal, "stealing" clicks meant for its Close/X buttons.
    // That's exactly the "View window doesn't close properly" bug --
    // bumping this above Search's 1000 (matching the Print modal's tier)
    // makes it reliably win the stack whenever it's opened from Search.
    if (!document.getElementById('retailViewItemsModal')) {
        const viewItemsHTML = `
        <div id="retailViewItemsModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(15, 23, 42, 0.6); backdrop-filter: blur(4px); z-index: 1001; justify-content: center; align-items: center;">
            <div class="modal-content-box" style="background: white; padding: 30px; border-radius: 12px; width: 90%; max-width: 900px; max-height: 90vh; overflow-y: auto; box-shadow: 0 20px 50px rgba(0,0,0,0.5);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 15px;">
                    <h3 id="retailViewModalTitle" style="margin: 0;"><i class="fa-solid fa-list" style="color: #2563eb;"></i> Invoice Items</h3>
                    <button id="retailCloseViewModalBtn" type="button" style="background: none; border: none; font-size: 1.5rem; cursor: pointer; color: #64748b;">&times;</button>
                </div>
                <div id="retailViewItemsContent"></div>
                <div style="margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end; border-top: 1px solid #e2e8f0; padding-top: 20px;">
                    <button id="retailPrintViewBtn" type="button" style="background: #2563eb; color: white; border: none; padding: 10px 25px; border-radius: 6px; cursor: pointer;">
                        <i class="fa-solid fa-print"></i> Print
                    </button>
                    <button id="retailPdfViewBtn" type="button" style="background: #dc2626; color: white; border: none; padding: 10px 25px; border-radius: 6px; cursor: pointer;">
                        <i class="fa-solid fa-file-pdf"></i> PDF
                    </button>
                    <button id="retailCloseViewBtn" type="button" style="background: #f1f5f9; border: 1px solid #e2e8f0; padding: 10px 25px; border-radius: 6px; cursor: pointer;">Close</button>
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', viewItemsHTML);
    }

    // 3. Confirm Modal (generic themed dialog shell)
    // 🔥 CHANGED: this used to always be the "Would you like to print
    // the invoice?" prompt (hence the id/icon still saying "print").
    // Saving now prints automatically instead -- this same shell is
    // repurposed by the isolated queue-bridge script at the bottom of
    // this file for its "Send to Dispatch" popup (shown only when the
    // sale being saved is tied to a patient queue ticket), which
    // rewrites the icon/title/message/button text before showing it.
    // Left with its original id/default copy here so the modal always
    // exists in the DOM even before the bridge script (if any) touches it.
    if (!document.getElementById('retailPrintModal')) {
        const printModalHTML = `
        <div id="retailPrintModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(15, 23, 42, 0.6); backdrop-filter: blur(4px); z-index: 1001; justify-content: center; align-items: center;">
            <div class="modal-content-box" style="background: white; padding: 30px; border-radius: 12px; width: 90%; max-width: 400px; box-shadow: 0 20px 50px rgba(0,0,0,0.5); text-align: center;">
                <div style="margin-bottom: 20px;">
                    <i class="fa-solid fa-print" style="font-size: 3rem; color: #2563eb;"></i>
                </div>
                <h3 style="margin: 0 0 10px 0; color: #0f172a;">Invoice Saved Successfully!</h3>
                <p style="color: #64748b; margin-bottom: 20px;">Would you like to print the invoice?</p>
                <div style="display: flex; gap: 10px; justify-content: center;">
                    <button id="retailPrintYesBtn" type="button" style="background: #2563eb; color: white; border: none; padding: 10px 30px; border-radius: 6px; cursor: pointer;">
                        <i class="fa-solid fa-print"></i> Yes, Print
                    </button>
                    <button id="retailPrintNoBtn" type="button" style="background: #f1f5f9; border: 1px solid #e2e8f0; padding: 10px 30px; border-radius: 6px; cursor: pointer;">No</button>
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', printModalHTML);
    }

    // 4. Search Invoices/Quotations Modal
    if (!document.getElementById('retailSearchModal')) {
        const searchModalHTML = `
        <div id="retailSearchModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(15, 23, 42, 0.6); backdrop-filter: blur(4px); z-index: 1000; justify-content: center; align-items: center;">
            <div class="modal-content-box" style="background: white; padding: 30px; border-radius: 12px; width: 90%; max-width: 700px; max-height: 85vh; overflow-y: auto; box-shadow: 0 20px 50px rgba(0,0,0,0.5);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; border-bottom: 1px solid #e2e8f0; padding-bottom: 15px;">
                    <h3 style="margin: 0;"><i class="fa-solid fa-magnifying-glass" style="color: #2563eb;"></i> Search Invoices &amp; Quotations</h3>
                    <button id="retailCloseSearchModalBtn" type="button" style="background: none; border: none; font-size: 1.5rem; cursor: pointer; color: #64748b;">&times;</button>
                </div>
                <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                    <input type="text" id="retailSearchInput" placeholder="Invoice #, Quotation #, customer name, claim number, or bypass number..." style="flex: 1; padding: 10px 14px; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.9rem;">
                    <button id="retailSearchGoBtn" type="button" style="background: #2563eb; color: white; border: none; padding: 10px 24px; border-radius: 6px; cursor: pointer;">
                        <i class="fa-solid fa-magnifying-glass"></i> Search
                    </button>
                </div>
                <!-- 🔥 ADDED: quick worklist for the fingerprint-bypass
                     workflow -- see searchSalesRecords()'s onlyPendingClaim
                     handling. -->
                <label style="display:flex; align-items:center; gap:6px; margin-bottom:20px; font-size:0.8rem; color:#475569; cursor:pointer;">
                    <input type="checkbox" id="retailPendingClaimOnlyCheckbox">
                    Only NHIMA sales still needing a Claim Number (bypass approved &amp; waiting to be filled in)
                </label>
                <div id="retailSearchResults">
                    <div style="text-align: center; padding: 30px; color: #94a3b8;">
                        <i class="fa-solid fa-receipt" style="font-size: 2rem; display: block; margin-bottom: 10px; opacity: 0.3;"></i>
                        Enter a number and click Search. Leave blank and search to see the most recent 20.
                    </div>
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', searchModalHTML);
    }

    // 5. Dose Instructions Modal
    // 🔥 ADDED: replaces the old free-text "How to Take" field with a
    // structured builder -- qty per dose, which time(s) of day, before/after
    // food, and an optional note for rare/special cases. The generated
    // sentence is written into the same .retail-pos-how-to-take input that
    // already existed, so nothing downstream (save payload, sticker print,
    // loading a saved sale for edit) needed to change -- see
    // buildDoseSentence() and the wiring below.
    //
    // 🔥 EXTENDED: the original model only covered tablets/capsules. Added
    // a Form selector (Tablet/Capsule, Liquid, Injectable) that switches
    // which fields are relevant -- liquid swaps the unit to ml, injectable
    // swaps in a route (IM/IV/SC) + a unit choice (ml/vial(s)/ampoule(s)/
    // units) and a "single dose" toggle, and hides the Food section since
    // food timing doesn't apply to injections. See buildDoseSentence() and
    // applyDoseFormVisibility() below.
    if (!document.getElementById('retailDoseModal')) {
        const doseModalHTML = `
        <div id="retailDoseModal" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(15, 23, 42, 0.6); backdrop-filter: blur(4px); z-index: 1002; justify-content: center; align-items: center;">
            <div class="modal-content-box" style="background: white; padding: 25px; border-radius: 12px; width: 90%; max-width: 420px; max-height: 90vh; overflow-y: auto; box-shadow: 0 20px 50px rgba(0,0,0,0.5);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px;">
                    <h3 style="margin: 0; font-size: 1rem;"><i class="fa-solid fa-pills" style="color: #2563eb;"></i> Dosage Instructions</h3>
                    <button id="retailDoseCloseBtn" type="button" style="background: none; border: none; font-size: 1.4rem; cursor: pointer; color: #64748b;">&times;</button>
                </div>

                <div id="retailDoseHospitalRow" style="margin-bottom: 12px; padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc;">
                    <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; cursor:pointer; color:#0f172a;">
                        <input type="checkbox" id="retailDoseHospital"> Take this medicine to hospital (no instruction)
                    </label>
                </div>

                <div id="retailDoseMainFields">
                <div style="margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">Form</label>
                    <div style="display: flex; flex-wrap: wrap; gap: 4px; background: #f1f5f9; padding: 3px; border-radius: 6px; width: fit-content; max-width: 100%;">
                        <button type="button" class="retail-dose-form-btn active" data-form="tablet" style="padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; background: #2563eb; color: white; font-weight: 500; font-size: 0.74rem;">Tablet/Capsule</button>
                        <button type="button" class="retail-dose-form-btn" data-form="liquid" style="padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; background: transparent; color: #475569; font-size: 0.74rem;">Liquid</button>
                        <button type="button" class="retail-dose-form-btn" data-form="injectable" style="padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; background: transparent; color: #475569; font-size: 0.74rem;">Injectable</button>
                        <button type="button" class="retail-dose-form-btn" data-form="insulin" style="padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; background: transparent; color: #475569; font-size: 0.74rem;">Insulin</button>
                        <button type="button" class="retail-dose-form-btn" data-form="eyedrops" style="padding: 6px 10px; border: none; border-radius: 4px; cursor: pointer; background: transparent; color: #475569; font-size: 0.74rem;">Eye Drops</button>
                    </div>
                </div>

                <div id="retailDoseQtyRow" style="margin-bottom: 12px; display: flex; gap: 10px; align-items: flex-end;">
                    <div>
                        <label id="retailDoseQtyLabel" style="display: block; font-weight: 500; color: #475569; margin-bottom: 4px; font-size: 0.8rem;">Tablets per dose</label>
                        <input type="number" id="retailDoseQty" min="0.25" step="0.25" value="1" style="width: 90px; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.85rem;">
                    </div>
                    <div id="retailDoseUnitRow" style="display: none;">
                        <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 4px; font-size: 0.8rem;">Unit</label>
                        <select id="retailDoseUnit" style="padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.85rem;">
                            <option value="ml">ml</option>
                            <option value="vial">vial(s)</option>
                            <option value="ampoule">ampoule(s)</option>
                            <option value="units">units</option>
                        </select>
                    </div>
                </div>

                <div id="retailDoseInsulinSection" style="display: none; margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">Tick each time of day and type the dose in IU</label>
                    ${[['morning', 'Morning'], ['noon', 'Noon'], ['evening', 'Evening'], ['night', 'Night']].map(([k, l]) => `
                    <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
                        <label style="width: 92px; display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" class="retail-insulin-time" value="${k}"> ${l}</label>
                        <input type="number" class="retail-insulin-iu" data-time="${k}" min="0" step="0.5" disabled style="width: 80px; padding: 5px 8px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.85rem;">
                        <span style="font-size:0.8rem; color:#475569;">IU</span>
                    </div>`).join('')}
                </div>

                <div id="retailDoseEyeSection" style="display: none; margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">Which eye</label>
                    <div style="display: flex; gap: 12px;">
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseEye" class="retail-dose-eye" value="both" checked> Both eyes</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseEye" class="retail-dose-eye" value="right"> Right eye</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseEye" class="retail-dose-eye" value="left"> Left eye</label>
                    </div>
                </div>

                <div id="retailDoseRouteSection" style="display: none; margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">Route</label>
                    <div style="display: flex; gap: 10px;">
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseRoute" class="retail-dose-route" value="IM" checked> IM</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseRoute" class="retail-dose-route" value="IV"> IV</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="radio" name="retailDoseRoute" class="retail-dose-route" value="SC"> SC</label>
                    </div>
                </div>

                <div id="retailDoseOneTimeRow" style="display: none; margin-bottom: 12px;">
                    <label style="display:flex; align-items:center; gap:6px; font-size:0.82rem; cursor:pointer; color: #475569;">
                        <input type="checkbox" id="retailDoseOneTime"> Single (one-time / STAT) dose -- not a recurring schedule
                    </label>
                </div>

                <div id="retailDoseWhenSection" style="margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">When</label>
                    <div style="display: flex; flex-wrap: wrap; gap: 10px;">
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" class="retail-dose-time" value="morning"> Morning</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" class="retail-dose-time" value="noon"> Noon</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" class="retail-dose-time" value="evening"> Evening</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" class="retail-dose-time" value="bedtime"> Before Bed</label>
                    </div>
                </div>

                <div id="retailDoseFoodSection" style="margin-bottom: 12px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 6px; font-size: 0.8rem;">Food</label>
                    <div style="display: flex; gap: 14px;">
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" id="retailDoseAfterFood"> After Food</label>
                        <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer;"><input type="checkbox" id="retailDoseBeforeFood"> Before Food</label>
                    </div>
                </div>

                <div style="margin-bottom: 15px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 4px; font-size: 0.8rem;">Note (optional -- for rare/special cases)</label>
                    <textarea id="retailDoseNote" rows="2" placeholder="e.g. Take with plenty of water" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.8rem; resize: vertical; box-sizing: border-box;"></textarea>
                </div>
                </div><!-- /retailDoseMainFields -->

                <div id="retailDosePreview" style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 10px; margin-bottom: 15px; font-size: 0.78rem; color: #475569; min-height: 20px; white-space: pre-line;">
                    Tick a time above to see the generated instructions.
                </div>

                <div style="display: flex; gap: 8px; justify-content: flex-end; border-top: 1px solid #e2e8f0; padding-top: 12px;">
                    <button id="retailDoseCancelBtn" type="button" style="background: #f1f5f9; border: 1px solid #e2e8f0; padding: 8px 20px; border-radius: 6px; cursor: pointer; font-size: 0.85rem;">Cancel</button>
                    <button id="retailDoseApplyBtn" type="button" style="background: #2563eb; color: white; border: none; padding: 8px 20px; border-radius: 6px; cursor: pointer; font-size: 0.85rem;">Apply</button>
                </div>
            </div>
        </div>
        `;
        document.body.insertAdjacentHTML('beforeend', doseModalHTML);
    }

    // 🔥 FIX: now that the modals exist in the DOM, grab the real references.
    modal = document.getElementById('retailAddContactModal');
    closeBtn = document.getElementById('retailCloseModalBtn');
    cancelBtn = document.getElementById('retailCancelModalBtn');
    modalTitle = document.getElementById('retailAddModalTitle');
    modalFields = document.getElementById('retailModalDynamicFields');
    retailContactType = document.getElementById('retailContactType');
    contactForm = document.getElementById('retailAddContactForm');
    retailSaveContactBtn = document.getElementById('retailSaveContactBtn');
    retailPrintModal = document.getElementById('retailPrintModal');
    viewModal = document.getElementById('retailViewItemsModal');
    const retailDoseModal = document.getElementById('retailDoseModal');

    // 🔥 FIX: stop clicks anywhere inside a modal's content card from ever
    // bubbling up to `document`. This is the real fix for "click an input to
    // type and the modal disappears" — instead of trying to detect and
    // exclude inside-clicks at the document listener (fragile: breaks if
    // this script ever double-initializes, or if any inner element re-renders
    // and loses the .modal-content-box ancestor for a tick), we simply never
    // let those clicks leave the card in the first place. Attached once per
    // modal, right after the modal HTML exists in the DOM — survives the
    // dynamic innerHTML swaps in openNhimaModal/openPhoneModal because the
    // .modal-content-box element itself is never replaced, only its children.
    document.querySelectorAll('#retailAddContactModal .modal-content-box, #retailViewItemsModal .modal-content-box, #retailPrintModal .modal-content-box, #retailSearchModal .modal-content-box, #retailDoseModal .modal-content-box')
        .forEach(box => box.addEventListener('click', (e) => e.stopPropagation()));

    // ============================================
    // UNIVERSAL MODAL CLOSE HANDLERS (backdrop click closes the modal)
    // ============================================
    // 🔥 FIX: the modal elements (#retailAddContactModal etc.) are injected into
    // document.body ONCE (guarded above by `if (!document.getElementById(...))`)
    // and persist across container re-renders, so this listener genuinely
    // only needs to exist once too — attaching it on every init would stack
    // redundant handlers on every click, forever, for the life of the tab.
    if (!window.__retailPosDocListenersAttached) {
        let _modalCloseLock = false; // Prevents rapid open/close conflicts
        window.__retailPosSetModalCloseLock = (val) => { _modalCloseLock = val; };

        document.addEventListener('click', function (e) {
            function isModalVisible(modalElement) {
                if (!modalElement) return false;
                return modalElement.style.display !== 'none' && window.getComputedStyle(modalElement).display !== 'none';
            }

            // 🛑 CRITICAL: If a modal was just opened by a button, we skip the close logic for 200ms
            if (_modalCloseLock) return;

            // Clicks inside .modal-content-box never reach here now (stopped
            // above), so anything that does reach here for a visible modal is a
            // genuine backdrop click and it's safe to close on.
            const addModal = document.getElementById('retailAddContactModal');
            if (isModalVisible(addModal) && e.target.closest('#retailAddContactModal')) {
                addModal.style.display = 'none';
            }

            const viewModalEl = document.getElementById('retailViewItemsModal');
            if (isModalVisible(viewModalEl) && e.target.closest('#retailViewItemsModal')) {
                viewModalEl.style.display = 'none';
            }

            const printModalEl = document.getElementById('retailPrintModal');
            if (isModalVisible(printModalEl) && e.target.closest('#retailPrintModal')) {
                printModalEl.style.display = 'none';
            }

            const searchModalEl = document.getElementById('retailSearchModal');
            if (isModalVisible(searchModalEl) && e.target.closest('#retailSearchModal')) {
                searchModalEl.style.display = 'none';
            }

            const doseModalEl = document.getElementById('retailDoseModal');
            if (isModalVisible(doseModalEl) && e.target.closest('#retailDoseModal')) {
                doseModalEl.style.display = 'none';
            }
        });
    }

    // ============================================
    // 🔥 ADDED: DOSAGE INSTRUCTIONS MODAL LOGIC
    // ============================================
    // Turns (qty per dose, ticked times, before/after food, optional note)
    // into the plain-English sentence(s) that get printed on the medicine
    // sticker -- e.g. qty=2, morning+evening ticked, "after" food ticked ->
    //   "2 tablets in the morning after breakfast.
    //    2 tablets in the evening after dinner."
    // Each ticked time becomes its own line (joined with \n); the sticker's
    // .how-to-take CSS uses white-space: pre-line so those line breaks
    // actually render instead of collapsing into one run-on sentence.
    const DOSE_TIME_CONFIG = {
        morning: { phrase: 'in the morning', meal: 'breakfast' },
        noon: { phrase: 'at noon', meal: 'lunch' },
        evening: { phrase: 'in the evening', meal: 'dinner' },
        bedtime: { phrase: 'before bed', meal: null }
    };
    const DOSE_TIME_ORDER = ['morning', 'noon', 'evening', 'bedtime'];

    // 🔥 ADDED: best-guess dosage Form from a product's dosage_forms.name
    // (free text set in Product Master, e.g. "Tablet", "Syrup",
    // "Prefilled Syringe For Injection"). Only used as the modal's
    // starting point -- the cashier can always change it with the Form
    // buttons, and whatever they pick is what gets saved on the row.
    function classifyDosageForm(dosageFormName) {
        const n = (dosageFormName || '').toLowerCase();
        if (/insulin/.test(n)) return 'insulin';
        if (/\beye\b|ophthalm/.test(n)) return 'eyedrops';
        if (/inject|syringe|\bvial\b|ampoule|\biv\b|\bim\b|\bsc\b/.test(n)) return 'injectable';
        if (/syrup|suspension|solution|liquid|drops|elixir|linctus/.test(n)) return 'liquid';
        return 'tablet';
    }

    // 🔥 ADDED: best-effort, non-blocking lookup of a product's dosage form
    // so the Dosage Instructions modal can default to the right Form
    // automatically. Deliberately isolated in its own try/catch and never
    // awaited by the caller -- if this query fails or the relationship
    // doesn't resolve, it just leaves row.dataset.doseFormGuess unset (the
    // modal falls back to Tablet/Capsule), and never affects the real
    // product/batch/rate loading in the '.retail-pos-item' change handler.
    async function stashDoseFormGuess(row, productId) {
        try {
            const { data } = await supabaseClient
                .from('products')
                .select('dosage_forms(name)')
                .eq('id', productId)
                .maybeSingle();
            // Product name is also checked (e.g. "Mixtard Insulin", "Timolol Eye
            // Drops") because the dosage-form field often just says "Injection".
            const rowName = row.querySelector('.retail-pos-item option:checked')?.textContent || '';
            let guess = classifyDosageForm(data?.dosage_forms?.name);
            const byName = classifyDosageForm(rowName);
            if (byName === 'insulin' || byName === 'eyedrops') guess = byName;
            row.dataset.doseFormGuess = guess;
        } catch (e) {
            console.warn('Could not determine dosage form for product', productId, e);
        }
    }

    // Words used for the new Insulin / Eye Drops forms and the Hospital tick.
    // The sticker (dashboard-view.js, parseStickerDose) recognises exactly
    // these sentence shapes to draw boxes / eye + drop symbols / a cross --
    // so if you change the wording here, change it there too.
    const INSULIN_TIMES = [['morning', 'Morning'], ['noon', 'Noon'], ['evening', 'Evening'], ['night', 'Night']];
    const EYE_TEXT = { both: 'both eyes', right: 'the right eye', left: 'the left eye' };
    const EYE_WHEN_PHRASE = { morning: 'morning', noon: 'noon', evening: 'evening', bedtime: 'before bed' };

    function buildDoseSentence(state) {
        if (state.hospital) return 'Take this medicine to hospital.';

        if (state.form === 'insulin') {
            const lines = [];
            INSULIN_TIMES.forEach(([key, label]) => {
                const hit = (state.insulin || []).find(x => x.time === key);
                const iu = hit ? parseFloat(hit.iu) : NaN;
                if (hit && iu > 0) lines.push(`${label}: ${iu} IU`);
            });
            if (state.note && state.note.trim()) lines.push(state.note.trim());
            return lines.join('\n');
        }

        if (state.form === 'eyedrops') {
            const dn = parseFloat(state.qty);
            const drops = (dn && dn > 0) ? dn : 1;
            const whenKeys = DOSE_TIME_ORDER.filter(k => (state.times || []).includes(k)).map(k => EYE_WHEN_PHRASE[k]);
            const whenText = whenKeys.length <= 1 ? whenKeys.join('')
                : whenKeys.slice(0, -1).join(', ') + ' and ' + whenKeys[whenKeys.length - 1];
            let line = `${drops} ${drops === 1 ? 'drop' : 'drops'} in ${EYE_TEXT[state.eye] || EYE_TEXT.both}`;
            if (whenText) line += `, ${whenText}`;
            const lines = [line + '.'];
            if (state.note && state.note.trim()) lines.push(state.note.trim());
            return lines.join('\n');
        }

        const qtyNum = parseFloat(state.qty);
        const qty = (qtyNum && qtyNum > 0) ? qtyNum : 1;
        const form = state.form || 'tablet';
        const times = state.times || [];
        const foodRelation = state.foodRelation || ''; // 'after' | 'before' | ''
        const route = state.route || 'IM';
        const oneTime = !!state.oneTime;

        let amountText;
        if (form === 'liquid') {
            amountText = `${qty}ml`;
        } else if (form === 'injectable') {
            const unit = state.unit || 'ml';
            if (unit === 'ml') {
                amountText = `${qty}ml`;
            } else {
                const unitLabel = { vial: 'vial(s)', ampoule: 'ampoule(s)', units: 'units' }[unit] || unit;
                amountText = `${qty} ${unitLabel}`;
            }
        } else {
            const tabletWord = qty === 1 ? 'tablet' : 'tablets';
            amountText = `${qty} ${tabletWord}`;
        }

        const lines = [];

        if (form === 'injectable' && oneTime) {
            // Single/STAT administration -- no time-of-day schedule.
            lines.push(`${amountText} ${route}, single dose.`);
        } else if (form === 'injectable') {
            DOSE_TIME_ORDER
                .filter(key => times.includes(key))
                .forEach(key => {
                    const cfg = DOSE_TIME_CONFIG[key];
                    lines.push(`${amountText} ${route} ${cfg.phrase}.`);
                });
        } else {
            // Tablet/Capsule and Liquid -- identical shape to the original
            // model, just with amountText carrying the right unit.
            DOSE_TIME_ORDER
                .filter(key => times.includes(key))
                .forEach(key => {
                    const cfg = DOSE_TIME_CONFIG[key];
                    let line = `${amountText} ${cfg.phrase}`;
                    if (foodRelation) {
                        line += cfg.meal ? ` ${foodRelation} ${cfg.meal}` : `, ${foodRelation} food`;
                    }
                    lines.push(line + '.');
                });
        }

        if (state.note && state.note.trim()) {
            lines.push(state.note.trim());
        }

        return lines.join('\n');
    }

    let doseModalTargetRow = null;
    let currentDoseForm = 'tablet';

    const doseFormBtns = document.querySelectorAll('.retail-dose-form-btn');
    const doseQtyLabel = document.getElementById('retailDoseQtyLabel');
    const doseQtyInput = document.getElementById('retailDoseQty');
    const doseUnitRow = document.getElementById('retailDoseUnitRow');
    const doseUnitSelect = document.getElementById('retailDoseUnit');
    const doseRouteSection = document.getElementById('retailDoseRouteSection');
    const doseRouteRadios = document.querySelectorAll('.retail-dose-route');
    const doseOneTimeRow = document.getElementById('retailDoseOneTimeRow');
    const doseOneTimeCheck = document.getElementById('retailDoseOneTime');
    const doseWhenSection = document.getElementById('retailDoseWhenSection');
    const doseFoodSection = document.getElementById('retailDoseFoodSection');
    const doseTimeChecks = document.querySelectorAll('.retail-dose-time');
    const doseAfterFoodCheck = document.getElementById('retailDoseAfterFood');
    const doseBeforeFoodCheck = document.getElementById('retailDoseBeforeFood');
    const doseNoteInput = document.getElementById('retailDoseNote');
    const dosePreviewEl = document.getElementById('retailDosePreview');
    const doseCloseBtn = document.getElementById('retailDoseCloseBtn');
    const doseCancelBtn = document.getElementById('retailDoseCancelBtn');
    const doseApplyBtn = document.getElementById('retailDoseApplyBtn');
    const doseHospitalCheck = document.getElementById('retailDoseHospital');
    const doseMainFields = document.getElementById('retailDoseMainFields');
    const doseQtyRow = document.getElementById('retailDoseQtyRow');
    const doseInsulinSection = document.getElementById('retailDoseInsulinSection');
    const doseEyeSection = document.getElementById('retailDoseEyeSection');
    const doseInsulinChecks = document.querySelectorAll('.retail-insulin-time');
    const doseInsulinInputs = document.querySelectorAll('.retail-insulin-iu');
    const doseEyeRadios = document.querySelectorAll('.retail-dose-eye');

    // Shows/hides the fields that only make sense for a given Form, and
    // keeps the Form buttons' active styling in sync. Called on open, on
    // Form change, and on the one-time-dose toggle (which also affects
    // whether the When section applies).
    function applyDoseFormVisibility(form) {
        if (doseQtyLabel) {
            doseQtyLabel.textContent = form === 'liquid' ? 'Amount per dose (ml)'
                : form === 'injectable' ? 'Amount per dose'
                : form === 'eyedrops' ? 'Drops per dose'
                : 'Tablets per dose';
        }

        const isInsulin = form === 'insulin';
        const isEye = form === 'eyedrops';
        if (doseQtyRow) doseQtyRow.style.display = isInsulin ? 'none' : 'flex';
        if (doseInsulinSection) doseInsulinSection.style.display = isInsulin ? 'block' : 'none';
        if (doseEyeSection) doseEyeSection.style.display = isEye ? 'block' : 'none';

        const isInjectable = form === 'injectable';
        if (doseUnitRow) doseUnitRow.style.display = isInjectable ? 'block' : 'none';
        if (doseRouteSection) doseRouteSection.style.display = isInjectable ? 'block' : 'none';
        if (doseOneTimeRow) doseOneTimeRow.style.display = isInjectable ? 'block' : 'none';
        if (doseFoodSection) doseFoodSection.style.display = (isInjectable || isInsulin || isEye) ? 'none' : 'block';

        const hideWhen = isInsulin || (isInjectable && !!doseOneTimeCheck?.checked);
        if (doseWhenSection) doseWhenSection.style.display = hideWhen ? 'none' : 'block';

        doseFormBtns.forEach(btn => {
            const active = btn.dataset.form === form;
            btn.style.background = active ? '#2563eb' : 'transparent';
            btn.style.color = active ? 'white' : '#475569';
        });
    }

    doseFormBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            currentDoseForm = btn.dataset.form;
            applyDoseFormVisibility(currentDoseForm);
            updateDosePreview();
        });
    });

    if (doseUnitSelect) doseUnitSelect.addEventListener('change', updateDosePreview);
    doseRouteRadios.forEach(r => r.addEventListener('change', updateDosePreview));
    if (doseOneTimeCheck) {
        doseOneTimeCheck.addEventListener('change', () => {
            applyDoseFormVisibility(currentDoseForm);
            updateDosePreview();
        });
    }

    function readDoseModalState() {
        const checkedRoute = Array.from(doseRouteRadios).find(r => r.checked);
        return {
            form: currentDoseForm,
            qty: doseQtyInput ? doseQtyInput.value : 1,
            unit: doseUnitSelect ? doseUnitSelect.value : 'ml',
            route: checkedRoute ? checkedRoute.value : 'IM',
            oneTime: !!doseOneTimeCheck?.checked,
            times: Array.from(doseTimeChecks).filter(cb => cb.checked).map(cb => cb.value),
            foodRelation: doseAfterFoodCheck?.checked ? 'after' : (doseBeforeFoodCheck?.checked ? 'before' : ''),
            note: doseNoteInput ? doseNoteInput.value : '',
            hospital: !!doseHospitalCheck?.checked,
            eye: (Array.from(doseEyeRadios).find(r => r.checked) || {}).value || 'both',
            insulin: Array.from(doseInsulinChecks).filter(cb => cb.checked).map(cb => {
                const inp = Array.from(doseInsulinInputs).find(i => i.dataset.time === cb.value);
                return { time: cb.value, iu: inp ? inp.value : '' };
            })
        };
    }

    // Hospital tick greys out everything else (no instruction is printed).
    function applyHospitalState() {
        const on = !!doseHospitalCheck?.checked;
        if (doseMainFields) {
            doseMainFields.style.opacity = on ? '0.4' : '1';
            doseMainFields.style.pointerEvents = on ? 'none' : 'auto';
        }
    }
    if (doseHospitalCheck) {
        doseHospitalCheck.addEventListener('change', () => { applyHospitalState(); updateDosePreview(); });
    }
    doseEyeRadios.forEach(r => r.addEventListener('change', () => updateDosePreview()));
    doseInsulinChecks.forEach(cb => cb.addEventListener('change', () => {
        const inp = Array.from(doseInsulinInputs).find(i => i.dataset.time === cb.value);
        if (inp) {
            inp.disabled = !cb.checked;
            if (!cb.checked) inp.value = '';
            else inp.focus();
        }
        updateDosePreview();
    }));
    doseInsulinInputs.forEach(inp => inp.addEventListener('input', () => updateDosePreview()));

    function updateDosePreview() {
        if (!dosePreviewEl) return;
        const sentence = buildDoseSentence(readDoseModalState());
        dosePreviewEl.textContent = sentence || 'Tick a time above to see the generated instructions.';
    }

    // Before/After food are mutually exclusive -- a dose can't logically be
    // both, so ticking one clears the other rather than allowing both on.
    if (doseAfterFoodCheck && doseBeforeFoodCheck) {
        doseAfterFoodCheck.addEventListener('change', () => {
            if (doseAfterFoodCheck.checked) doseBeforeFoodCheck.checked = false;
            updateDosePreview();
        });
        doseBeforeFoodCheck.addEventListener('change', () => {
            if (doseBeforeFoodCheck.checked) doseAfterFoodCheck.checked = false;
            updateDosePreview();
        });
    }

    doseTimeChecks.forEach(cb => cb.addEventListener('change', updateDosePreview));
    if (doseNoteInput) doseNoteInput.addEventListener('input', updateDosePreview);
    if (doseQtyInput) doseQtyInput.addEventListener('input', updateDosePreview);

    function openDoseModal(row) {
        if (!retailDoseModal || !row) return;
        doseModalTargetRow = row;

        // Restore the row's previously-chosen structured state if it has
        // one (stored as JSON on the row itself), otherwise fall back to a
        // best guess from the selected product's dosage form (stashed on
        // the row when the item was picked -- see the product 'change'
        // handler), else default to Tablet/Capsule. We deliberately don't
        // try to parse the generated sentence back apart, since that's
        // lossy/fragile; the structured state is the source of truth and
        // the sentence is just its output.
        let saved = null;
        try {
            saved = row.dataset.doseState ? JSON.parse(row.dataset.doseState) : null;
        } catch (e) {
            saved = null;
        }

        currentDoseForm = saved?.form || row.dataset.doseFormGuess || 'tablet';

        if (doseQtyInput) doseQtyInput.value = saved?.qty ?? 1;
        if (doseUnitSelect) doseUnitSelect.value = saved?.unit || 'ml';
        doseRouteRadios.forEach(r => { r.checked = (saved?.route || 'IM') === r.value; });
        if (doseOneTimeCheck) doseOneTimeCheck.checked = !!saved?.oneTime;
        doseTimeChecks.forEach(cb => cb.checked = !!(saved?.times || []).includes(cb.value));
        if (doseAfterFoodCheck) doseAfterFoodCheck.checked = saved?.foodRelation === 'after';
        if (doseBeforeFoodCheck) doseBeforeFoodCheck.checked = saved?.foodRelation === 'before';
        if (doseNoteInput) doseNoteInput.value = saved?.note || '';
        if (doseHospitalCheck) doseHospitalCheck.checked = !!saved?.hospital;
        doseEyeRadios.forEach(r => { r.checked = (saved?.eye || 'both') === r.value; });
        doseInsulinChecks.forEach(cb => {
            const hit = (saved?.insulin || []).find(x => x.time === cb.value);
            cb.checked = !!hit;
            const inp = Array.from(doseInsulinInputs).find(i => i.dataset.time === cb.value);
            if (inp) { inp.disabled = !hit; inp.value = hit ? hit.iu : ''; }
        });
        applyHospitalState();

        applyDoseFormVisibility(currentDoseForm);
        updateDosePreview();
        retailDoseModal.style.display = 'flex';
    }

    function closeDoseModal() {
        if (retailDoseModal) retailDoseModal.style.display = 'none';
        doseModalTargetRow = null;
    }

    if (doseCloseBtn) doseCloseBtn.addEventListener('click', closeDoseModal);
    if (doseCancelBtn) doseCancelBtn.addEventListener('click', closeDoseModal);

    if (doseApplyBtn) {
        doseApplyBtn.addEventListener('click', () => {
            if (!doseModalTargetRow) return;
            const state = readDoseModalState();
            const sentence = buildDoseSentence(state);

            const targetInput = doseModalTargetRow.querySelector('.retail-pos-how-to-take');
            // A text <input> silently deletes line breaks, which is why saved
            // sentences used to run together ("...morning.1 tablet in the
            // evening."). Lines are now joined with " | " instead; the sticker
            // splits them back into separate lines.
            if (targetInput) targetInput.value = sentence.split('\n').join(' | ');
            doseModalTargetRow.dataset.doseState = JSON.stringify(state);

            closeDoseModal();
        });
    }

    // Opens the modal from either the pencil button or a click on the
    // (readonly) sentence display itself -- delegated on posTableBody so
    // it keeps working for every row added later via addPOSRow()'s
    // cloneNode(), with no per-row wiring needed.
    if (posTableBody) {
        posTableBody.addEventListener('click', (e) => {
            const trigger = e.target.closest('.retail-dose-edit-btn, .retail-pos-how-to-take');
            if (trigger) {
                openDoseModal(trigger.closest('tr'));
            }
        });
    }

    // ============================================
    // TOAST NOTIFICATION SYSTEM
    // ============================================
    function showToast(message, type = 'success') {
        if (typeof window.showToast === 'function' && window.showToast !== showToast) {
            window.showToast(message, type);
            return;
        }
        showLocalToast(message, type);
    }

    function showLocalToast(message, type = 'success') {
        const existing = document.querySelector('#customToast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.id = 'customToast';
        const bgColor = type === 'success' ? '#059669' : type === 'error' ? '#dc2626' : '#f59e0b';
        toast.style.cssText = `
            position: fixed; top: 20px; right: 20px;
            padding: 16px 24px; border-radius: 8px;
            color: white; font-weight: 500; z-index: 99999;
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
    }

    // ============================================
    // 🔥 CHART OF ACCOUNTS - AUTO CREATE MISSING ACCOUNTS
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
        { code: '5001', name: 'COGS - Retail', type: 'Expense', category: 'Cost of Goods Sold', normal_balance: 'Debit' },
        { code: '6900', name: 'Bad Debt Expense - NHIMA Rejected Claims', type: 'Expense', category: 'Operating Expense', normal_balance: 'Debit' }
    ];

    // 🔥 PERF FIX: this used to run on every single save -- and, because
    // createSaleAccountingEntries() called it directly AND
    // getAccountCodesFromChartOfAccounts() called it again right
    // afterwards, it actually ran TWICE per save. Each run checked every
    // required account ONE AT A TIME (a separate SELECT, and an INSERT if
    // missing, per account) -- up to REQUIRED_ACCOUNTS.length * 2
    // sequential round-trips just for this housekeeping step, before any
    // real accounting work even started. REQUIRED_ACCOUNTS is a fixed list
    // baked into this file -- it never changes while the page is open --
    // so once it's confirmed present there's no reason to check again this
    // session. Now: checked in a single query, missing ones (if any)
    // created in a single batch insert, and skipped entirely after the
    // first successful run.
    let chartOfAccountsSynced = false;

    async function ensureChartOfAccounts() {
        if (chartOfAccountsSynced) {
            return { created: 0, existing: REQUIRED_ACCOUNTS.length, cached: true };
        }

        try {
            const codes = REQUIRED_ACCOUNTS.map(a => a.code);
            const { data: existingAccounts, error: findError } = await supabaseClient
                .from('chart_of_accounts')
                .select('code')
                .in('code', codes);

            if (findError) throw findError;

            const existingCodes = new Set((existingAccounts || []).map(a => a.code));
            const missing = REQUIRED_ACCOUNTS.filter(a => !existingCodes.has(a.code));

            let created = 0;
            if (missing.length > 0) {
                const { error: insertError } = await supabaseClient
                    .from('chart_of_accounts')
                    .insert(missing.map(account => ({
                        code: account.code,
                        name: account.name,
                        type: account.type,
                        category: account.category,
                        normal_balance: account.normal_balance,
                        created_at: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    })));

                if (insertError) {
                    console.error('Error creating missing accounts:', insertError);
                } else {
                    created = missing.length;
                    missing.forEach(a => console.log(`✅ Created account: ${a.code} - ${a.name}`));
                }
            }

            const existing = REQUIRED_ACCOUNTS.length - missing.length;
            console.log(`✅ Chart of Accounts sync complete: ${created} created, ${existing} existing`);
            chartOfAccountsSynced = true;
            return { created, existing };

        } catch (error) {
            console.error('Error ensuring chart of accounts:', error);
            return { created: 0, existing: 0, error };
        }
    }

    // ============================================
    // 🔥 GET ACCOUNT CODES - WITH AUTO-CREATE
    // ============================================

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

            console.log('✅ Account codes loaded:', accountMap);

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
                cogs_retail: accountMap['cogs_retail'] || '5001',
                bad_debt_expense: accountMap['bad_debt_expense_nhima_rejected_claims'] || '6900'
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
                cogs_retail: '5001',
                bad_debt_expense: '6900'
            };
        }
    }

    // ============================================
    // 🔥 ADDED: auth-retry wrapper for writes to tables that have no
    // server-side safety net (unlike sales, whose accounting entries
    // are now posted by a DB trigger -- see
    // post_retail_sale_accounting()). `customers` was one of the
    // tables actually caught failing RLS in today's (2026-09-05)
    // Postgres logs ("new row violates row-level security policy for
    // table \"customers\"", 08:03-08:10, 6 rejections) -- consistent
    // with a browser tab's session token going stale (e.g. an
    // auto-refresh timer throttled while the tab was backgrounded)
    // and the request going out with a dead token before the client
    // noticed. A single `insert()` there fails silently (see
    // ensureCustomerExists() below, which just returns null), so the
    // sale proceeds with no customer attached and nobody is told.
    //
    // This wraps one write attempt: if it comes back looking like an
    // auth/RLS rejection, force a session refresh and try exactly
    // once more before giving up for real. `operationFn` must be a
    // function returning the awaited {data, error} result of a
    // Supabase call (so it can be safely re-invoked).
    async function withAuthRetry(operationFn) {
        let result = await operationFn();
        const err = result?.error;
        const looksLikeAuthRejection = err && (
            err.code === '42501' ||
            err.code === 'PGRST301' ||
            /row-level security|jwt|permission denied/i.test(err.message || '')
        );

        if (looksLikeAuthRejection) {
            console.warn('⚠️ Write rejected (looks like a stale session) -- refreshing session and retrying once:', err.message);
            try {
                await supabaseClient.auth.refreshSession();
            } catch (refreshError) {
                console.error('Session refresh failed:', refreshError);
            }
            result = await operationFn();
        }

        return result;
    }

    // 🔥 ADDED: a persistent, dismiss-yourself banner for failures that
    // must not go unnoticed -- replaces alert(), which blocks the page
    // until clicked and is easy to dismiss without really reading (this
    // is exactly how the real accounting-post failures on 2026-09-05
    // went unnoticed for hours). Stacks if more than one fires; each
    // stays until someone clicks "Dismiss".
    function showPersistentFailureBanner(message) {
        let container = document.getElementById('persistentFailureBannerContainer');
        if (!container) {
            container = document.createElement('div');
            container.id = 'persistentFailureBannerContainer';
            container.style.cssText = 'position:fixed; top:0; left:0; right:0; z-index:9999; display:flex; flex-direction:column; gap:2px;';
            document.body.appendChild(container);
        }

        const banner = document.createElement('div');
        banner.style.cssText = 'background:#fef2f2; border-bottom:2px solid #dc2626; color:#7f1d1d; padding:12px 16px; font-size:0.9rem; display:flex; align-items:center; justify-content:space-between; gap:16px; box-shadow:0 2px 6px rgba(0,0,0,0.15);';
        banner.innerHTML = `
            <span style="flex:1;">${message}</span>
            <button type="button" style="flex-shrink:0; background:#dc2626; color:white; border:none; border-radius:6px; padding:6px 14px; font-weight:600; cursor:pointer;">Dismiss</button>
        `;
        banner.querySelector('button').addEventListener('click', () => banner.remove());
        container.appendChild(banner);
    }

    // ============================================
    // 🔥 CUSTOMER EXISTENCE ENSURER
    // ============================================

    // 🔥 ADDED: safeguard against a repeat of the ALL-CAPS-vs-Proper-Case
    // mess found and cleaned up across customers/products/suppliers/etc.
    // Only touches a value that is ENTIRELY caps -- anything already
    // mixed-case is left exactly as typed.
    function toProperCaseIfAllCaps(str) {
        if (!str) return str;
        const trimmed = str.trim();
        if (trimmed.length > 2 && trimmed === trimmed.toUpperCase() && trimmed !== trimmed.toLowerCase()) {
            return trimmed.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
        }
        return str;
    }

    // SPEED (Oct 2026): the customer is already looked up / created the
    // moment an NHIMA member or phone is picked on screen, and then the
    // SAME lookups ran again at Save (2-4 extra round trips to the server
    // while the cashier waits). The id found the first time is remembered
    // here for 10 minutes so Save can skip them. Anything unusual (a
    // failed save, no id found) clears/ignores the cache and falls back to
    // the full lookup below, exactly as before.
    const CUSTOMER_ID_CACHE_TTL_MS = 10 * 60 * 1000;
    const retailCustomerIdCache = new Map();

    function customerCacheKey(customerData, clientType) {
        if (!customerData) return null;
        if (clientType === 'NHIMA' && customerData.nhima_number) return `N|${customerData.nhima_number}`;
        if (customerData.phone) return `P|${customerData.phone}`;
        return null;
    }

    async function ensureCustomerExists(customerData, clientType) {
        const key = customerCacheKey(customerData, clientType);
        if (key) {
            const hit = retailCustomerIdCache.get(key);
            if (hit && (Date.now() - hit.at) < CUSTOMER_ID_CACHE_TTL_MS) return hit.id;
        }
        const id = await ensureCustomerExistsUncached(customerData, clientType);
        if (key && id) retailCustomerIdCache.set(key, { id, at: Date.now() });
        return id;
    }

    async function ensureCustomerExistsUncached(customerData, clientType) {
        try {
            let phone = customerData.phone;
            let fullName = toProperCaseIfAllCaps(customerData.full_name || 'Unknown Customer');
            let address = customerData.address || '';
            let nhimaNumber = customerData.nhima_number || null;
            let nrc = customerData.nrc || null;

            if (clientType === 'NHIMA' && nhimaNumber) {
                const { data: nhimaMember, error: nhimaError } = await supabaseClient
                    .from('nhima_members')
                    .select('phone, full_name, address, nrc')
                    .eq('nhima_number', nhimaNumber)
                    .maybeSingle();

                if (!nhimaError && nhimaMember) {
                    phone = phone || nhimaMember.phone || '';
                    fullName = fullName || toProperCaseIfAllCaps(nhimaMember.full_name) || 'Unknown Customer';
                    address = address || nhimaMember.address || '';
                    nrc = nrc || nhimaMember.nrc || null;
                }
            }

            if (!phone || phone === '') {
                if (clientType === 'NHIMA' && nhimaNumber) {
                    phone = `NHIMA-${nhimaNumber}`;
                } else {
                    phone = `CUST-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
                }
                console.warn(`⚠️ No phone available, using placeholder: ${phone}`);
            }

            const { data: existingCustomer, error: findError } = await supabaseClient
                .from('customers')
                .select('id, phone, full_name, address, customer_type')
                .eq('phone', phone)
                .maybeSingle();

            if (!findError && existingCustomer) {
                return existingCustomer.id;
            }

            // 🔥 For NHIMA, also check by nhima_number
            if (clientType === 'NHIMA' && nhimaNumber) {
                const { data: nhimaCustomer, error: nhimaFindError } = await supabaseClient
                    .from('customers')
                    .select('id')
                    .eq('nhima_number', nhimaNumber)
                    .maybeSingle();

                if (!nhimaFindError && nhimaCustomer) {
                    return nhimaCustomer.id;
                }
            }

            // 🔥 FIX: removed `updated_at` here — your `customers` table
            // doesn't have that column (confirmed by the Supabase error:
            // "Could not find the 'updated_at' column of 'customers' in the
            // schema cache"). This was silently making every new-customer
            // insert fail with a 400, so ensureCustomerExists() fell back to
            // the slower "sync NHIMA members then retry" path every single
            // time instead of just creating the customer directly.
            const customerRecord = {
                full_name: fullName,
                phone: phone,
                address: address,
                customer_type: clientType || 'REGULAR',
                created_at: new Date().toISOString()
            };

            if (clientType === 'NHIMA' && nhimaNumber) {
                customerRecord.nhima_number = nhimaNumber;
                customerRecord.nrc = nrc || '';
            }

            const { data: newCustomer, error: insertError } = await withAuthRetry(() =>
                supabaseClient
                    .from('customers')
                    .insert([customerRecord])
                    .select()
            );

            if (insertError) {
                console.error('Error creating customer:', insertError);
                if (insertError.code === '23505') {
                    const { data: retryCustomer } = await supabaseClient
                        .from('customers')
                        .select('id')
                        .eq('phone', phone)
                        .maybeSingle();

                    if (retryCustomer) {
                        return retryCustomer.id;
                    }
                }
                return null;
            }

            console.log(`✅ Customer created: ${fullName} (${phone})`);
            return newCustomer[0].id;

        } catch (error) {
            console.error('Error in ensureCustomerExists:', error);
            return null;
        }
    }

    // 🔥 FIX: the `customers` table has CHECK constraints on full_name /
    // nhima_number / nrc / phone format (added elsewhere to keep that
    // table clean -- customers_full_name_format, customers_nhima_number_
    // format, customers_nrc_format, customers_phone_format). This sync
    // writes straight from nhima_members, whose data comes from NHIMA's
    // own exports and isn't guaranteed to match those formats (checked
    // live: 61 existing customer rows and counting hit this). Any one bad
    // field used to fail the WHOLE update/insert with a raw 400 -- and
    // since this runs on every single Retail POS load (see the
    // fire-and-forget call at module init below), that was 60+ failed
    // requests every time, for every user, forever. Each field is now
    // only written if it actually passes the same format the database
    // enforces; a bad source value is left out (so the customer's
    // existing good value survives) instead of blocking the sync of the
    // other, valid fields.
    const NHIMA_SYNC_NAME_RE = /^[A-Za-z][A-Za-z '.-]*$/;
    const NHIMA_SYNC_NUMBER_RE = /^(?:\d{14}\/\d{2}|NHA\d{13}\/\d{2})$/;
    const NHIMA_SYNC_NRC_RE = /^\d{6}\/\d{2}\/\d$/;
    const NHIMA_SYNC_PHONE_RE = /^\+260\d{9}$/;

    // EGRESS FIX (Oct 2026): this used to run on EVERY Retail POS load and
    // made ~2 requests per NHIMA member (3,400+ members -> ~7,000 requests
    // and ~14,000 with CORS preflights per page load, per user), which
    // pushed the Supabase project over its free egress quota. It now:
    //   1. runs at most once every 12 hours per browser (unless forced),
    //   2. reads all customers in a few paged requests and compares in
    //      memory instead of one lookup per member,
    //   3. only sends an update when a value actually changed.
    const NHIMA_SYNC_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

    async function syncNhimaMemberToCustomers(force) {
        try {
            if (!force) {
                try {
                    const last = Number(localStorage.getItem('nhimaSyncAt') || 0);
                    if (Date.now() - last < NHIMA_SYNC_MIN_INTERVAL_MS) return;
                } catch (_) { /* storage unavailable -- just run */ }
            }

            const { data: nhimaMembers, error } = await supabaseClient
                .from('nhima_members')
                .select('*');

            if (error) throw error;

            // One paged read of customers, then look up in memory.
            const custByPhone = new Map();
            const custByNhima = new Map();
            for (let from = 0; ; from += 1000) {
                const { data: page, error: pageError } = await supabaseClient
                    .from('customers')
                    .select('id, phone, full_name, nhima_number, nrc')
                    .order('id')
                    .range(from, from + 999);
                if (pageError) throw pageError;
                (page || []).forEach(c => {
                    if (c.phone) custByPhone.set(c.phone, c);
                    if (c.nhima_number) custByNhima.set(c.nhima_number, c);
                });
                if (!page || page.length < 1000) break;
            }

            let synced = 0;
            for (const member of nhimaMembers) {
                let customerExists = false;
                // Only trust member.phone for lookup/insert if it's
                // actually in the format customers.phone requires --
                // otherwise fall back to the same NHIMA- placeholder
                // ensureCustomerExists() uses, so this stays consistent
                // with how a customer created at sale time would look.
                const rawPhone = member.phone && String(member.phone).trim();
                const validPhone = rawPhone && NHIMA_SYNC_PHONE_RE.test(rawPhone) ? rawPhone : null;
                const phone = validPhone || (member.nhima_number ? `NHIMA-${member.nhima_number}` : null);

                if (phone) {
                    const existing = custByPhone.get(phone);

                    if (existing) {
                        const updatePayload = {};
                        if (member.full_name && NHIMA_SYNC_NAME_RE.test(member.full_name)) {
                            updatePayload.full_name = member.full_name;
                        }
                        if (!member.nhima_number || member.nhima_number === '' || NHIMA_SYNC_NUMBER_RE.test(member.nhima_number)) {
                            updatePayload.nhima_number = member.nhima_number || null;
                        }
                        const nrcValue = member.nrc || '';
                        if (nrcValue === '' || NHIMA_SYNC_NRC_RE.test(nrcValue)) {
                            updatePayload.nrc = nrcValue;
                        }

                        // Only write fields that really changed.
                        Object.keys(updatePayload).forEach(k => {
                            if ((existing[k] ?? '') === (updatePayload[k] ?? '')) delete updatePayload[k];
                        });

                        if (Object.keys(updatePayload).length > 0) {
                            const { error: updateError } = await supabaseClient
                                .from('customers')
                                .update(updatePayload)
                                .eq('id', existing.id);
                            if (updateError) {
                                console.warn(`⚠️ Could not sync customer ${existing.id} from NHIMA member ${member.nhima_number}:`, updateError);
                            }
                        }
                        customerExists = true;
                    }
                }

                if (!customerExists && member.nhima_number) {
                    if (custByNhima.get(member.nhima_number)) {
                        customerExists = true;
                    }
                }

                if (!customerExists && phone) {
                    const insertName = member.full_name && NHIMA_SYNC_NAME_RE.test(member.full_name)
                        ? member.full_name
                        : toProperCaseIfAllCaps(member.full_name);

                    if (!insertName || !NHIMA_SYNC_NAME_RE.test(insertName)) {
                        // Source name still doesn't pass the format check
                        // (digits/symbols in it) -- skip creating a row
                        // here rather than fail the insert outright.
                        // ensureCustomerExists() will handle this member
                        // properly (with its own validation) the moment
                        // they actually make a purchase.
                        console.warn(`⚠️ Skipping NHIMA pre-sync for nhima_number ${member.nhima_number} -- name "${member.full_name}" doesn't pass the customers table's format check.`);
                        continue;
                    }

                    const insertNhimaNumber = (!member.nhima_number || member.nhima_number === '' || NHIMA_SYNC_NUMBER_RE.test(member.nhima_number))
                        ? (member.nhima_number || null)
                        : null;
                    const insertNrc = (member.nrc && NHIMA_SYNC_NRC_RE.test(member.nrc)) ? member.nrc : '';

                    const { error: insertError } = await supabaseClient
                        .from('customers')
                        .insert([{
                            full_name: insertName,
                            phone: phone,
                            address: member.address || '',
                            customer_type: 'NHIMA',
                            nhima_number: insertNhimaNumber,
                            nrc: insertNrc,
                            created_at: new Date().toISOString()
                        }]);

                    if (!insertError) {
                        synced++;
                    } else {
                        console.warn(`⚠️ Could not pre-sync NHIMA member ${member.nhima_number} to customers:`, insertError);
                    }
                }
            }

            if (synced > 0) {
                console.log(`✅ Synced ${synced} NHIMA members to customers table`);
            }
            try { localStorage.setItem('nhimaSyncAt', String(Date.now())); } catch (_) { /* ignore */ }

        } catch (error) {
            console.error('Error syncing NHIMA members:', error);
        }
    }

    // ============================================
    // 🔥 ACCOUNTING ENTRIES - PROPER RECEIVABLE FOR NHIMA
    // ============================================

    async function createSaleAccountingEntries(saleData, saleRecord) {
        try {
            await ensureChartOfAccounts();
            const accountCodes = await getAccountCodesFromChartOfAccounts();

            if (!accountCodes) {
                console.error('❌ Could not fetch account codes');
                return createSaleAccountingEntriesFallback(saleData, saleRecord);
            }

            const entryDate = new Date().toISOString().split('T')[0];
            const subType = saleData.client_sub_type;
            const paymentType = saleData.payment.type;
            const saleId = saleData.sale_id;

            const revenueMap = {
                'NHIMA': accountCodes.retail_nhima_sales,
                'STAFF': accountCodes.retail_staff_sales,
                'ONLINE': accountCodes.retail_online_sales,
                'REGULAR': accountCodes.retail_regular_sales
            };
            const revenueAccount = revenueMap[subType] || accountCodes.retail_regular_sales;

            let debitAccount = '';
            let debitDescription = '';

            // ✅ NHIMA is ALWAYS Credit (Accounts Receivable)
            if (subType === 'NHIMA') {
                debitAccount = accountCodes.accounts_receivable;
                debitDescription = `NHIMA Credit sale - ${saleId}`;
                console.log('💰 NHIMA sale: Using Accounts Receivable (Credit)');
            } else {
                if (paymentType === 'Credit') {
                    debitAccount = accountCodes.accounts_receivable;
                    debitDescription = `Credit sale - ${saleId}`;
                } else if (paymentType === 'Cash') {
                    debitAccount = accountCodes.cash_zmw;
                    debitDescription = `Cash payment - ${saleId}`;
                } else if (paymentType === 'Bank Transfer') {
                    debitAccount = accountCodes.bank_zmw;
                    debitDescription = `Bank Transfer payment - ${saleId}`;
                } else {
                    debitAccount = accountCodes.cash_zmw;
                    debitDescription = `${paymentType} payment - ${saleId}`;
                }
                console.log(`💰 ${subType} sale: Using ${debitAccount} for ${paymentType}`);
            }

            const totalAmount = saleData.totals.grand_total || 0;
            const taxAmount = saleData.totals.tax || 0;

            const cogsAmount = saleData.items.reduce((sum, item) => {
                const costPrice = item.cost_per_unit || 0;
                let packSize = 1;
                if (item.pack_size && item.pack_size !== 'EACH') {
                    const parsed = parseInt(item.pack_size);
                    if (!isNaN(parsed)) packSize = parsed;
                }
                return sum + (costPrice * item.qty * packSize);
            }, 0);

            console.log(`💰 COGS: ${cogsAmount}, Total: ${totalAmount}, Tax: ${taxAmount}`);

            const journalNumber = `SAL-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase()}`;

            const revenueJournal = {
                entry_date: entryDate,
                reference: saleId || 'SALE-' + Date.now(),
                description: `Retail ${subType} sale - ${saleId}`,
                journal_number: journalNumber,
                status: 'Posted',
                created_at: new Date().toISOString()
            };

            const { data: journal, error: journalError } = await supabaseClient
                .from('journal_entries')
                .insert([revenueJournal])
                .select();

            if (journalError) throw journalError;

            const journalId = journal[0].id;
            const lines = [];

            lines.push({
                journal_entry_id: journalId,
                account_code: debitAccount,
                description: debitDescription,
                debit: totalAmount,
                credit: 0
            });

            lines.push({
                journal_entry_id: journalId,
                account_code: revenueAccount,
                description: `Revenue from ${subType} sale - ${saleId}`,
                debit: 0,
                credit: totalAmount
            });

            if (taxAmount > 0) {
                lines.push({
                    journal_entry_id: journalId,
                    account_code: accountCodes.sales_tax_payable,
                    description: `VAT on ${subType} sale - ${saleId}`,
                    debit: 0,
                    credit: taxAmount
                });
            }

            if (lines.length > 0) {
                const { error: lineError } = await supabaseClient
                    .from('journal_lines')
                    .insert(lines);
                if (lineError) throw lineError;
            }

            console.log(`✅ Revenue journal ${journalNumber} created with ${lines.length} lines`);
            console.log(`   Debit: ${debitAccount} - ${debitDescription}`);
            console.log(`   Credit: ${revenueAccount} - Revenue (${totalAmount})`);
            if (taxAmount > 0) {
                console.log(`   Credit: ${accountCodes.sales_tax_payable} - VAT (${taxAmount})`);
            }

            if (cogsAmount > 0) {
                const cogsJournalNumber = `COG-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase()}`;

                const cogsJournal = {
                    entry_date: entryDate,
                    reference: `${saleId}-COGS`,
                    description: `COGS for ${subType} sale - ${saleId}`,
                    journal_number: cogsJournalNumber,
                    status: 'Posted',
                    created_at: new Date().toISOString()
                };

                const { data: cogsJournalData, error: cogsJournalError } = await supabaseClient
                    .from('journal_entries')
                    .insert([cogsJournal])
                    .select();

                if (cogsJournalError) throw cogsJournalError;

                const cogsJournalId = cogsJournalData[0].id;

                const cogsLines = [
                    {
                        journal_entry_id: cogsJournalId,
                        account_code: accountCodes.cogs_retail,
                        description: `COGS for ${subType} sale - ${saleId}`,
                        debit: cogsAmount,
                        credit: 0
                    },
                    {
                        journal_entry_id: cogsJournalId,
                        account_code: accountCodes.inventory,
                        description: `Inventory reduction from sale - ${saleId}`,
                        debit: 0,
                        credit: cogsAmount
                    }
                ];

                const { error: cogsLineError } = await supabaseClient
                    .from('journal_lines')
                    .insert(cogsLines);

                if (cogsLineError) throw cogsLineError;

                console.log(`✅ COGS journal ${cogsJournalNumber} created`);
                console.log(`   Debit: ${accountCodes.cogs_retail} - COGS (${cogsAmount})`);
                console.log(`   Credit: ${accountCodes.inventory} - Inventory (${cogsAmount})`);
            }

            console.log(`✅ All accounting entries created for ${saleId}`);
            return true;

        } catch (error) {
            console.error('Error creating accounting entries:', error);
            console.warn('⚠️ Accounting entries failed but sale was saved successfully.');
            try {
                return await createSaleAccountingEntriesFallback(saleData, saleRecord);
            } catch (fallbackError) {
                console.error('Fallback also failed:', fallbackError);
                return false;
            }
        }
    }

    // ============================================
    // FALLBACK ACCOUNTING ENTRIES
    // ============================================

    async function createSaleAccountingEntriesFallback(saleData, saleRecord) {
        console.warn('⚠️ Using fallback hardcoded account codes');

        try {
            await ensureChartOfAccounts();

            const entryDate = new Date().toISOString().split('T')[0];
            const subType = saleData.client_sub_type;
            const paymentType = saleData.payment.type;
            const saleId = saleData.sale_id;

            let revenueAccount = '4002';
            if (subType === 'NHIMA') revenueAccount = '4001';
            else if (subType === 'STAFF') revenueAccount = '4004';
            else if (subType === 'ONLINE') revenueAccount = '4003';

            let debitAccount = '1111';
            let debitDescription = '';

            if (subType === 'NHIMA') {
                debitAccount = '1200';
                debitDescription = `NHIMA Credit sale - ${saleId}`;
            } else if (paymentType === 'Credit') {
                debitAccount = '1200';
                debitDescription = `Credit sale - ${saleId}`;
            } else if (paymentType === 'Cash') {
                debitAccount = '1111';
                debitDescription = `Cash payment - ${saleId}`;
            } else if (paymentType === 'Bank Transfer') {
                debitAccount = '1121';
                debitDescription = `Bank Transfer payment - ${saleId}`;
            } else {
                debitAccount = '1111';
                debitDescription = `${paymentType} payment - ${saleId}`;
            }

            const totalAmount = saleData.totals.grand_total || 0;
            const taxAmount = saleData.totals.tax || 0;

            const cogsAmount = saleData.items.reduce((sum, item) => {
                const costPrice = item.cost_per_unit || 0;
                let packSize = 1;
                if (item.pack_size && item.pack_size !== 'EACH') {
                    const parsed = parseInt(item.pack_size);
                    if (!isNaN(parsed)) packSize = parsed;
                }
                return sum + (costPrice * item.qty * packSize);
            }, 0);

            const journalNumber = `SAL-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase()}`;

            const revenueJournal = {
                entry_date: entryDate,
                reference: saleId || 'SALE-' + Date.now(),
                description: `Retail ${subType} sale - ${saleId}`,
                journal_number: journalNumber,
                status: 'Posted',
                created_at: new Date().toISOString()
            };

            const { data: journal, error: journalError } = await supabaseClient
                .from('journal_entries')
                .insert([revenueJournal])
                .select();

            if (journalError) throw journalError;

            const journalId = journal[0].id;
            const lines = [];

            lines.push({
                journal_entry_id: journalId,
                account_code: debitAccount,
                description: debitDescription,
                debit: totalAmount,
                credit: 0
            });
            lines.push({
                journal_entry_id: journalId,
                account_code: revenueAccount,
                description: `Revenue from ${subType} sale - ${saleId}`,
                debit: 0,
                credit: totalAmount
            });

            if (taxAmount > 0) {
                lines.push({
                    journal_entry_id: journalId,
                    account_code: '2100',
                    description: `VAT on ${subType} sale - ${saleId}`,
                    debit: 0,
                    credit: taxAmount
                });
            }

            await supabaseClient.from('journal_lines').insert(lines);

            if (cogsAmount > 0) {
                const cogsJournalNumber = `COG-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase()}`;

                const cogsJournal = {
                    entry_date: entryDate,
                    reference: `${saleId}-COGS`,
                    description: `COGS for ${subType} sale - ${saleId}`,
                    journal_number: cogsJournalNumber,
                    status: 'Posted',
                    created_at: new Date().toISOString()
                };

                const { data: cogsData, error: cogsError } = await supabaseClient
                    .from('journal_entries')
                    .insert([cogsJournal])
                    .select();

                if (cogsError) throw cogsError;

                await supabaseClient.from('journal_lines').insert([
                    {
                        journal_entry_id: cogsData[0].id,
                        account_code: '5001',
                        description: `COGS for ${subType} sale - ${saleId}`,
                        debit: cogsAmount,
                        credit: 0
                    },
                    {
                        journal_entry_id: cogsData[0].id,
                        account_code: '1400',
                        description: `Inventory reduction - ${saleId}`,
                        debit: 0,
                        credit: cogsAmount
                    }
                ]);
            }

            console.log(`✅ Fallback accounting entries created for ${saleId}`);
            return true;

        } catch (error) {
            console.error('Fallback accounting failed:', error);
            return false;
        }
    }

    // ============================================
    // CLIENT TYPE LOGIC
    // ============================================
    function resetCustomerFields() {
        const nhimaName = document.getElementById('retailCustomerName');
        const nrc = document.getElementById('retailNrc');
        const phone = document.getElementById('retailPhoneNumber');
        const address = document.getElementById('retailAddress');
        const nhimaNumber = document.getElementById('retailNhimaNumber');
        const claimNumber = document.getElementById('retailClaimNumber');
        const bypassNumber = document.getElementById('retailBypassNumber');
        // 🔥 ADDED: the visible search inputs sitting in front of the
        // NHIMA/Phone selects don't get cleared just by resetting the
        // hidden select's .value (that assignment doesn't dispatch
        // 'change', which is what the search-input sync listener in
        // initSearchableSelect() listens for) -- clear them directly here.
        const nhimaNumberSearch = document.getElementById('retailNhimaNumberSearch');

        if (nhimaName) nhimaName.value = '';
        if (nrc) nrc.value = '';
        if (phone) phone.value = '';
        if (address) address.value = '';
        if (nhimaNumber) nhimaNumber.value = '';
        if (nhimaNumberSearch) nhimaNumberSearch.value = '';
        if (claimNumber) claimNumber.value = '';
        if (bypassNumber) bypassNumber.value = '';
        const nhimaGrossEl = document.getElementById('retailNhimaGross');
        if (nhimaGrossEl) nhimaGrossEl.value = '';

        const regName = document.getElementById('retailRegName');
        const regAddress = document.getElementById('retailRegAddress');
        const regPhone = document.getElementById('retailRegPhone');
        const regPhoneSearch = document.getElementById('retailRegPhoneSearch');

        if (regName) regName.value = '';
        if (regAddress) regAddress.value = '';
        if (regPhone) regPhone.value = '';
        if (regPhoneSearch) regPhoneSearch.value = '';

        if (clientHistoryContainer) {
            clientHistoryContainer.style.display = 'none';
            historyVisible = false;
            if (historyToggleIcon) {
                historyToggleIcon.className = 'fa-solid fa-chevron-down';
            }
        }
        if (historyBadge) {
            historyBadge.style.display = 'none';
        }
    }

    function resetPOSTable() {
        const rows = posTableBody.querySelectorAll('tr');
        rows.forEach((row, index) => {
            if (index > 0) {
                row.remove();
            }
        });

        const firstRow = posTableBody.querySelector('tr:first-child');
        if (firstRow) {
            const itemSelect = firstRow.querySelector('.retail-pos-item');
            const batchSelect = firstRow.querySelector('.retail-pos-batch');
            const packInput = firstRow.querySelector('.retail-pos-pack-size');
            const expiryInput = firstRow.querySelector('.retail-pos-expiry');
            const taxInput = firstRow.querySelector('.retail-pos-tax');
            const rateInput = firstRow.querySelector('.retail-pos-rate');
            const qtyInput = firstRow.querySelector('.retail-pos-qty');
            const totalInput = firstRow.querySelector('.retail-pos-total');
            const daysInput = firstRow.querySelector('.retail-pos-days');
            const howToTakeInput = firstRow.querySelector('.retail-pos-how-to-take');
            const searchInput = firstRow.querySelector('.retail-pos-item-search');

            if (itemSelect) itemSelect.value = '';
            if (searchInput) searchInput.value = '';
            if (batchSelect) batchSelect.innerHTML = `<option value="">Select Batch</option>`;
            if (packInput) packInput.value = '';
            if (expiryInput) expiryInput.value = '';
            if (taxInput) taxInput.value = '';
            if (rateInput) rateInput.value = '';
            if (qtyInput) {
                qtyInput.value = '1';
                qtyInput.disabled = false;
                qtyInput.max = '';
            }
            if (totalInput) totalInput.value = '';
            if (daysInput) daysInput.value = '0';
            // 🔥 FIX: also clear the structured dose state stored on the row
            // (see the Dosage Instructions modal) -- otherwise reopening the
            // modal on this now-blank row would still show the previous
            // item's ticked times/food/note.
            if (howToTakeInput) {
                howToTakeInput.value = '';
                const doseStateRow = howToTakeInput.closest('tr');
                if (doseStateRow) delete doseStateRow.dataset.doseState;
            }

            if (itemSelect) {
                loadProductDropdownsForRow(itemSelect);
            }
        }
        updateTotals();
    }

    // (currentClientType is now declared near the top of this file -- see
    // the comment there -- so it's available to generateNextSaleId() at
    // init time.)
    let currentSaleData = null;
    let lastSavedSaleData = null;

    if (clientBtns.length > 0) {
        clientBtns.forEach(btn => {
            btn.addEventListener('click', function () {
                clientBtns.forEach(b => {
                    b.style.background = 'transparent';
                    b.style.color = '#475569';
                });
                this.style.background = '#2563eb';
                this.style.color = 'white';

                const type = this.dataset.type;
                currentClientType = type;

                resetCustomerFields();
                resetPOSTable();

                if (type === 'NHIMA') {
                    if (nhimaFields) nhimaFields.style.display = 'block';
                    if (regularFields) regularFields.style.display = 'none';
                    if (paymentSelect) {
                        paymentSelect.value = 'Credit';
                        paymentSelect.disabled = true;
                    }
                    // 🔥 ADDED: NHIMA sales never go through a quotation --
                    // stock is checked and reserved against the claim right
                    // away, so a "Quotation" step doesn't make sense here
                    // and was just confusing to have on-screen. Hidden only
                    // for NHIMA; every other client type keeps it.
                    if (quoteBtn) quoteBtn.style.display = 'none';
                } else {
                    if (nhimaFields) nhimaFields.style.display = 'none';
                    if (regularFields) regularFields.style.display = 'block';
                    if (paymentSelect) {
                        paymentSelect.value = 'Cash';
                        paymentSelect.disabled = false;
                    }
                    if (quoteBtn) quoteBtn.style.display = '';
                }

                updateRowRates();
                updateTotals();
                generateNextSaleId();
            });
        });
    }

    // ============================================
    // PAYMENT TYPE LOGIC
    // ============================================
    if (paymentType && paymentNoteBox) {
        paymentType.addEventListener('change', function () {
            const val = this.value;
            if (val === 'Airtel Money' || val === 'Bank Transfer') {
                paymentNoteBox.style.display = 'block';
            } else {
                paymentNoteBox.style.display = 'none';
                const noteInput = document.getElementById('retailPaymentNote');
                if (noteInput) noteInput.value = '';
            }
        });
    }

    // ============================================
    // NHIMA DROPDOWN AUTO-POPULATE
    // ============================================
    if (nhimaSelect) {
        nhimaSelect.addEventListener('change', async function () {
            const nhimaNumber = this.value;
            if (!nhimaNumber) {
                document.getElementById('retailCustomerName').value = '';
                document.getElementById('retailNrc').value = '';
                document.getElementById('retailPhoneNumber').value = '';
                document.getElementById('retailAddress').value = '';
                if (historyBadge) historyBadge.style.display = 'none';
                if (clientHistoryContainer) {
                    clientHistoryContainer.style.display = 'none';
                    historyVisible = false;
                    if (historyToggleIcon) {
                        historyToggleIcon.className = 'fa-solid fa-chevron-down';
                    }
                }
                return;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('nhima_members')
                    .select('full_name, nrc, phone, address')
                    .eq('nhima_number', nhimaNumber)
                    .maybeSingle();

                if (error) throw error;

                if (data) {
                    document.getElementById('retailCustomerName').value = data.full_name || '';
                    document.getElementById('retailNrc').value = data.nrc || '';
                    document.getElementById('retailPhoneNumber').value = data.phone || '';
                    document.getElementById('retailAddress').value = data.address || '';

                    await ensureCustomerExists({
                        nhima_number: nhimaNumber,
                        full_name: data.full_name || '',
                        phone: data.phone || '',
                        address: data.address || '',
                        nrc: data.nrc || ''
                    }, 'NHIMA');
                }

                await loadClientHistory();

            } catch (err) {
                console.error("Error fetching NHIMA details:", err);
            }
        });
    }

    // ============================================
    // PHONE DROPDOWN AUTO-POPULATE
    // ============================================
    if (phoneSelect) {
        phoneSelect.addEventListener('change', async function () {
            const phone = this.value;
            if (!phone) {
                document.getElementById('retailRegName').value = '';
                document.getElementById('retailRegAddress').value = '';
                if (historyBadge) historyBadge.style.display = 'none';
                if (clientHistoryContainer) {
                    clientHistoryContainer.style.display = 'none';
                    historyVisible = false;
                    if (historyToggleIcon) {
                        historyToggleIcon.className = 'fa-solid fa-chevron-down';
                    }
                }
                return;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('customers')
                    .select('full_name, address')
                    .eq('phone', phone)
                    .maybeSingle();

                if (error) throw error;

                if (data) {
                    document.getElementById('retailRegName').value = data.full_name || '';
                    document.getElementById('retailRegAddress').value = data.address || '';
                }

                await loadClientHistory();

            } catch (err) {
                console.error("Error fetching customer details:", err);
            }
        });
    }

    // ============================================
    // CUSTOMER ENTRY VALIDATION (NHIMA / NRC / Phone / Name)
    // ============================================
    // 🔥 ADDED: guards against the exact kind of bad data found across
    // customer records -- digits typed into the name field, malformed NRC
    // and NHIMA numbers, inconsistent phone formats (some with +260, some
    // without, some the wrong length entirely). Formats below were
    // confirmed against the real live data (not guessed):
    //   - NHIMA Number: 14 digits + "/" + 2 digits (81% of real records,
    //     e.g. 49310691110129/00), OR "NHA" + 13 digits + "/" + 2 digits
    //     for the NHA-prefixed variant.
    //   - NRC: 6 digits + "/" + 2 digits + "/" + 1 digit (e.g. 123456/78/9).
    //   - Phone: fixed +260 country code + exactly 9 digits, no leading 0.
    //   - Name: letters only (spaces/hyphens/apostrophes/periods allowed
    //     for names like "O'Brien" or "Jr."), no digits, no length cap.
    const ZM_PHONE_DIGITS = 9;
    const NRC_REGEX = /^\d{6}\/\d{2}\/\d$/;
    const NHIMA_REGEX = /^(?:\d{14}\/\d{2}|NHA\d{13}\/\d{2})$/;
    const NAME_REGEX = /^[A-Za-z][A-Za-z '.-]*$/;

    function sanitizeNameInput(el) {
        if (!el) return;
        el.addEventListener('input', () => {
            const cleaned = el.value.replace(/[^A-Za-z '.-]/g, '');
            if (cleaned !== el.value) el.value = cleaned;
        });
    }

    function sanitizePhoneDigitsInput(el) {
        if (!el) return;
        el.addEventListener('input', () => {
            const digits = el.value.replace(/\D/g, '').slice(0, ZM_PHONE_DIGITS);
            if (digits !== el.value) el.value = digits;
        });
    }

    function sanitizeNrcInput(el) {
        if (!el) return;
        el.addEventListener('input', () => {
            const digits = el.value.replace(/\D/g, '').slice(0, 9); // 6 + 2 + 1
            let formatted = digits.slice(0, 6);
            if (digits.length > 6) formatted += '/' + digits.slice(6, 8);
            if (digits.length > 8) formatted += '/' + digits.slice(8, 9);
            el.value = formatted;
        });
    }

    function validateNameValue(value, fieldLabel) {
        const trimmed = (value || '').trim();
        if (!trimmed) return null; // required-ness is checked separately
        if (!NAME_REGEX.test(trimmed)) {
            return `${fieldLabel} can only contain letters, no numbers -- got "${value}"`;
        }
        return null;
    }

    function validateNrcValue(value) {
        const trimmed = (value || '').trim();
        if (!trimmed) return null; // NRC is optional
        if (!NRC_REGEX.test(trimmed)) {
            return `NRC must be in the format 123456/78/9 (6 digits / 2 digits / 1 digit) -- got "${value}"`;
        }
        return null;
    }

    function validateNhimaNumberValue(value) {
        const trimmed = (value || '').trim().toUpperCase();
        if (!NHIMA_REGEX.test(trimmed)) {
            return `NHIMA Number must be 14 digits + "/" + 2 digits (e.g. 49310691110129/00), or "NHA" + 13 digits + "/" + 2 digits -- got "${value}"`;
        }
        return null;
    }

    function buildZmPhone(digitsValue) {
        const digits = (digitsValue || '').replace(/\D/g, '');
        return digits ? `+260${digits}` : '';
    }

    function validatePhoneDigitsValue(digitsValue, required) {
        const digits = (digitsValue || '').replace(/\D/g, '');
        if (!digits) {
            return required ? 'Phone Number is required' : null;
        }
        if (digits.length !== ZM_PHONE_DIGITS) {
            return `Phone Number must be exactly ${ZM_PHONE_DIGITS} digits after +260 (e.g. 971234567) -- got ${digits.length} digit(s)`;
        }
        return null;
    }

    // ============================================
    // ADD CONTACT MODAL FUNCTIONS
    // ============================================

    function openNhimaModal() {
        if (!modal) return;

        document.getElementById('retailContactType').value = 'NHIMA';
        document.getElementById('retailAddModalTitle').innerHTML = '<i class="fa-solid fa-user-plus" style="color: #2563eb;"></i> Add NHIMA Member';

        document.getElementById('retailModalDynamicFields').innerHTML = `
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">NHIMA Number *</label>
                <input type="text" id="retailNewNhimaNumber" required placeholder="e.g. 49310691110129/00" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
                <small style="color: #94a3b8; font-size: 0.72rem;">14 digits + "/" + 2 digits, or "NHA" + 13 digits + "/" + 2 digits</small>
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Full Name *</label>
                <input type="text" id="retailNewNhimaName" required placeholder="Enter full name" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">NRC Number</label>
                <input type="text" id="retailNewNhimaNrc" placeholder="123456/78/9" maxlength="11" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Phone Number</label>
                <div style="display: flex; gap: 6px; align-items: center;">
                    <span style="padding: 6px 10px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem; color: #475569; flex-shrink: 0;">+260</span>
                    <input type="text" id="retailNewNhimaPhone" inputmode="numeric" maxlength="9" placeholder="971234567" style="flex: 1; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
                </div>
                <small style="color: #94a3b8; font-size: 0.72rem;">9 digits, no leading 0</small>
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Address</label>
                <input type="text" id="retailNewNhimaAddress" placeholder="Enter address" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
            </div>
        `;
        sanitizeNameInput(document.getElementById('retailNewNhimaName'));
        sanitizeNrcInput(document.getElementById('retailNewNhimaNrc'));
        sanitizePhoneDigitsInput(document.getElementById('retailNewNhimaPhone'));

        // 🔥 FIX: engage the close-lock so the universal "click outside
        // closes modal" handler ignores clicks for a moment right after
        // opening. Goes through window.__retailPosSetModalCloseLock rather
        // than a bare `_modalCloseLock` reference, because that variable
        // only exists in the scope of whichever init call first attached
        // the document click listener (see the `if (!window.__retailPosDocListenersAttached)`
        // block above) — on a second+ init, a direct reference here would
        // throw a ReferenceError and silently break the "Add NHIMA" button.
        if (window.__retailPosSetModalCloseLock) window.__retailPosSetModalCloseLock(true);
        requestAnimationFrame(() => {
            modal.style.display = 'flex';
            setTimeout(() => {
                if (window.__retailPosSetModalCloseLock) window.__retailPosSetModalCloseLock(false);
            }, 250);
        });
    }

    function openPhoneModal() {
        if (!modal) return;

        document.getElementById('retailContactType').value = 'PHONE';
        document.getElementById('retailAddModalTitle').innerHTML = '<i class="fa-solid fa-user-plus" style="color: #2563eb;"></i> Add Customer';

        document.getElementById('retailModalDynamicFields').innerHTML = `
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Full Name *</label>
                <input type="text" id="retailNewPhoneName" required placeholder="Enter full name" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Phone Number *</label>
                <div style="display: flex; gap: 6px; align-items: center;">
                    <span style="padding: 6px 10px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem; color: #475569; flex-shrink: 0;">+260</span>
                    <input type="text" id="retailNewPhoneNumber" required inputmode="numeric" maxlength="9" placeholder="971234567" style="flex: 1; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
                </div>
                <small style="color: #94a3b8; font-size: 0.72rem;">9 digits, no leading 0</small>
            </div>
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 3px; font-size: 0.85rem;">Address</label>
                <input type="text" id="retailNewPhoneAddress" placeholder="Enter address" style="width: 100%; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.9rem;">
            </div>
        `;
        sanitizeNameInput(document.getElementById('retailNewPhoneName'));
        sanitizePhoneDigitsInput(document.getElementById('retailNewPhoneNumber'));

        // 🔥 FIX: same lock as openNhimaModal — prevents the modal from
        // closing itself immediately after opening. See the comment in
        // openNhimaModal() above for why this goes through the global
        // setter instead of a direct `_modalCloseLock` reference.
        if (window.__retailPosSetModalCloseLock) window.__retailPosSetModalCloseLock(true);
        requestAnimationFrame(() => {
            modal.style.display = 'flex';
            setTimeout(() => {
                if (window.__retailPosSetModalCloseLock) window.__retailPosSetModalCloseLock(false);
            }, 250);
        });
    }

    // ============================================
    // ADD NHIMA BUTTON
    // ============================================
    // 🔥 FIX: guarded with a dataset flag on the button itself (same idiom
    // as __posContainer.dataset.posInitialized up top) -- this is a real
    // <button>, found via getElementById, so if the surrounding modal HTML
    // ever ends up inserted into the page more than once (e.g. the
    // container-level init guard doesn't apply here because
    // #retailPosContainer isn't actually wrapping this page), getElementById
    // still resolves to the SAME original node every time, and without this
    // guard each extra init would stack ANOTHER 'click' listener onto it.
    // That's exactly the shape of bug reported: registering one NHIMA
    // patient fired the save logic more than once for a single click --
    // one insert won (the patient really was saved), the other(s) hit the
    // real unique-constraint and surfaced as a raw "duplicate key" error
    // even though nothing had actually gone wrong.
    if (addNhimaBtn && addNhimaBtn.dataset.listenerAttached !== 'true') {
        addNhimaBtn.dataset.listenerAttached = 'true';
        addNhimaBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation(); // 🛑 STOPS the click from bubbling up to the document
            openNhimaModal();
        });
    }

    // ============================================
    // ADD PHONE BUTTON
    // ============================================
    if (addPhoneBtn && addPhoneBtn.dataset.listenerAttached !== 'true') {
        addPhoneBtn.dataset.listenerAttached = 'true';
        addPhoneBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation(); // 🛑 STOPS the click from bubbling up to the document
            openPhoneModal();
        });
    }

    // ============================================
    // MODAL FORM SUBMISSION
    // ============================================
    if (contactForm && contactForm.dataset.listenerAttached !== 'true') {
        contactForm.dataset.listenerAttached = 'true';
        contactForm.addEventListener('submit', async function (e) {
            e.preventDefault();

            const contactTypeValue = document.getElementById('retailContactType').value;

            if (contactTypeValue === 'NHIMA') {
                const nhimaNumberRaw = document.getElementById('retailNewNhimaNumber')?.value.trim();
                const fullName = document.getElementById('retailNewNhimaName')?.value.trim();
                const nrc = document.getElementById('retailNewNhimaNrc')?.value.trim();
                const phoneDigits = document.getElementById('retailNewNhimaPhone')?.value.trim();
                const address = document.getElementById('retailNewNhimaAddress')?.value.trim();

                if (!nhimaNumberRaw) {
                    alert('NHIMA Number is required');
                    return;
                }
                if (!fullName) {
                    alert('Full Name is required');
                    return;
                }

                // 🔥 ADDED: format validation -- see the block above
                // openNhimaModal() for exactly what each field accepts and
                // why (derived from the real live data, not guessed).
                const nhimaNumber = nhimaNumberRaw.toUpperCase();
                const validationError = validateNhimaNumberValue(nhimaNumber)
                    || validateNameValue(fullName, 'Full Name')
                    || validateNrcValue(nrc)
                    || validatePhoneDigitsValue(phoneDigits, false);
                if (validationError) {
                    alert(validationError);
                    return;
                }
                const phone = buildZmPhone(phoneDigits);

                retailSaveContactBtn.disabled = true;
                retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

                try {
                    // 🔥 FIX: was checking .select('nhima_number') only, so a
                    // false-positive "already exists" gave no way to tell
                    // WHY it thought that -- which patient it's supposedly
                    // registered to, or whether the stored value has some
                    // invisible difference (extra space, different dash,
                    // etc.) from what was just typed. Now selects full_name
                    // too and echoes both the typed value and the exact
                    // stored value back in the alert, so the very next time
                    // this fires, the cause is visible immediately instead
                    // of needing a database lookup to diagnose.
                    const { data: existing, error: checkError } = await supabaseClient
                        .from('nhima_members')
                        .select('nhima_number, full_name')
                        .eq('nhima_number', nhimaNumber)
                        .maybeSingle();

                    if (checkError && checkError.code !== 'PGRST116') {
                        throw checkError;
                    }

                    if (existing) {
                        alert(`NHIMA Number "${nhimaNumber}" already exists -- registered to ${existing.full_name || 'another patient'} (stored as "${existing.nhima_number}"). Please use a different number.`);
                        retailSaveContactBtn.disabled = false;
                        retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
                        return;
                    }

                    const { data, error } = await supabaseClient
                        .from('nhima_members')
                        .insert([{
                            nhima_number: nhimaNumber,
                            full_name: fullName,
                            nrc: nrc || '',
                            phone: phone || '',
                            address: address || ''
                        }])
                        .select();

                    // 🔥 FIX: a raw 23505 here (the real unique-constraint
                    // catching what the pre-check above missed -- e.g. a
                    // genuine race between two terminals registering the
                    // same NHIMA number within the same instant) used to
                    // fall straight through to the generic catch below and
                    // show the raw Postgres error text ("duplicate key
                    // value violates unique constraint ..."), which reads
                    // like a crash even on the one occasion it's actually
                    // just "someone beat you to it, and the record already
                    // exists" -- same friendly message as the pre-check,
                    // and the record is safely left as whichever attempt
                    // won, never duplicated.
                    if (error) {
                        if (error.code === '23505') {
                            alert(`NHIMA Number "${nhimaNumber}" was just registered (possibly by another terminal, or a double click). Nothing extra was saved -- please search for the existing record instead.`);
                            return;
                        }
                        throw error;
                    }

                    // 🔥 Also create customer entry for NHIMA member
                    if (data && data.length > 0) {
                        await ensureCustomerExists({
                            nhima_number: nhimaNumber,
                            full_name: fullName,
                            phone: phone || '',
                            address: address || '',
                            nrc: nrc || ''
                        }, 'NHIMA');
                    }

                    modal.style.display = 'none';
                    await loadNhimaDropdown();

                    if (data && data.length > 0) {
                        nhimaSelect.value = data[0].nhima_number;
                        nhimaSelect.dispatchEvent(new Event('change'));
                    }

                    alert('✅ NHIMA member added successfully!');

                } catch (error) {
                    console.error('Error saving NHIMA member:', error);
                    alert('❌ Error saving NHIMA member: ' + error.message);
                } finally {
                    retailSaveContactBtn.disabled = false;
                    retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
                }

            } else if (contactTypeValue === 'PHONE') {
                const fullName = document.getElementById('retailNewPhoneName')?.value.trim();
                const phoneDigits = document.getElementById('retailNewPhoneNumber')?.value.trim();
                const address = document.getElementById('retailNewPhoneAddress')?.value.trim();

                if (!fullName) {
                    alert('Full Name is required');
                    return;
                }
                if (!phoneDigits) {
                    alert('Phone Number is required');
                    return;
                }

                // 🔥 ADDED: format validation -- see the block above
                // openNhimaModal() for exactly what each field accepts and
                // why (derived from the real live data, not guessed).
                const validationError = validateNameValue(fullName, 'Full Name')
                    || validatePhoneDigitsValue(phoneDigits, true);
                if (validationError) {
                    alert(validationError);
                    return;
                }
                const phone = buildZmPhone(phoneDigits);

                retailSaveContactBtn.disabled = true;
                retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

                try {
                    const { data: existing, error: checkError } = await supabaseClient
                        .from('customers')
                        .select('phone')
                        .eq('phone', phone)
                        .maybeSingle();

                    if (checkError && checkError.code !== 'PGRST116') {
                        throw checkError;
                    }

                    if (existing) {
                        alert('Phone number already exists. Please use a different number.');
                        retailSaveContactBtn.disabled = false;
                        retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
                        return;
                    }

                    const { data, error } = await supabaseClient
                        .from('customers')
                        .insert([{
                            full_name: fullName,
                            phone: phone,
                            address: address || '',
                            customer_type: currentClientType || 'REGULAR'
                        }])
                        .select();

                    // 🔥 FIX: same reasoning as the NHIMA insert above -- a
                    // 23505 here means someone else's save (another
                    // terminal, or a double click) won the race, not a
                    // real failure, so it shouldn't read like one.
                    if (error) {
                        if (error.code === '23505') {
                            alert(`Phone number "${phone}" was just registered (possibly by another terminal, or a double click). Nothing extra was saved -- please search for the existing record instead.`);
                            return;
                        }
                        throw error;
                    }

                    modal.style.display = 'none';
                    await loadPhoneDropdown();

                    if (data && data.length > 0) {
                        phoneSelect.value = data[0].phone;
                        phoneSelect.dispatchEvent(new Event('change'));
                    }

                    alert('✅ Customer added successfully!');

                } catch (error) {
                    console.error('Error saving customer:', error);
                    alert('❌ Error saving customer: ' + error.message);
                } finally {
                    retailSaveContactBtn.disabled = false;
                    retailSaveContactBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
                }
            }
        });
    }

    // ============================================
    // QUICK FILL FUNCTIONS
    // ============================================
    function quickFillItem(productId, batchId, qty, keepHistoryOpen = true) {
        if (!productId) {
            alert('Product not found');
            return;
        }

        const rows = posTableBody.querySelectorAll('tr');
        let targetRow = rows[rows.length - 1];

        const lastItemSelect = targetRow?.querySelector('.retail-pos-item');
        if (lastItemSelect && lastItemSelect.value) {
            addPOSRow();
            const newRows = posTableBody.querySelectorAll('tr');
            targetRow = newRows[newRows.length - 1];
        }

        if (!targetRow) return;

        const itemSelect = targetRow.querySelector('.retail-pos-item');
        if (itemSelect) {
            const option = Array.from(itemSelect.options).find(opt => opt.value === productId);
            if (option) {
                itemSelect.value = productId;
                itemSelect.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                loadProductDropdownsForRow(itemSelect).then(() => {
                    const option = Array.from(itemSelect.options).find(opt => opt.value === productId);
                    if (option) {
                        itemSelect.value = productId;
                        itemSelect.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                });
                return;
            }
        }

        setTimeout(() => {
            const qtyInput = targetRow.querySelector('.retail-pos-qty');
            if (qtyInput) {
                qtyInput.value = qty || 1;
                qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }, 300);

        if (!keepHistoryOpen && toggleHistoryBtn) {
            toggleHistoryBtn.click();
        }

        targetRow.style.background = '#dbeafe';
        setTimeout(() => {
            targetRow.style.background = '';
        }, 2000);
    }

    async function addAllItemsFromSale(saleId) {
        try {
            const { data: sale, error } = await supabaseClient
                .from('sales')
                .select('*')
                .eq('id', saleId)
                .maybeSingle();

            if (error) throw error;

            const items = sale.items || [];
            if (items.length === 0) {
                alert('No items in this sale.');
                return;
            }

            const hasItems = posTableBody.querySelectorAll('tr').length > 0;
            let confirmClear = true;

            if (hasItems) {
                const firstRow = posTableBody.querySelector('tr:first-child');
                const firstItem = firstRow?.querySelector('.retail-pos-item');
                if (firstItem && firstItem.value) {
                    confirmClear = confirm('Clear current items and add all from this sale?');
                }
            }

            if (!confirmClear) return;

            const rows = posTableBody.querySelectorAll('tr');
            rows.forEach((row, index) => {
                if (index > 0) row.remove();
            });

            const firstRow = posTableBody.querySelector('tr:first-child');
            if (firstRow) {
                const itemSelect = firstRow.querySelector('.retail-pos-item');
                const batchSelect = firstRow.querySelector('.retail-pos-batch');
                const packInput = firstRow.querySelector('.retail-pos-pack-size');
                const taxInput = firstRow.querySelector('.retail-pos-tax');
                const rateInput = firstRow.querySelector('.retail-pos-rate');
                const qtyInput = firstRow.querySelector('.retail-pos-qty');
                const totalInput = firstRow.querySelector('.retail-pos-total');
                const daysInput = firstRow.querySelector('.retail-pos-days');
                const howToTakeInput = firstRow.querySelector('.retail-pos-how-to-take');
                const searchInput = firstRow.querySelector('.retail-pos-item-search');

                if (itemSelect) itemSelect.value = '';
                if (searchInput) searchInput.value = '';
                if (batchSelect) batchSelect.innerHTML = `<option value="">Select Batch</option>`;
                if (packInput) packInput.value = '';
                if (taxInput) taxInput.value = '';
                if (rateInput) rateInput.value = '';
                if (qtyInput) qtyInput.value = '1';
                if (totalInput) totalInput.value = '';
                if (daysInput) daysInput.value = '0';
                // 🔥 FIX: also clear the structured dose state stored on the row
            // (see the Dosage Instructions modal) -- otherwise reopening the
            // modal on this now-blank row would still show the previous
            // item's ticked times/food/note.
            if (howToTakeInput) {
                howToTakeInput.value = '';
                const doseStateRow = howToTakeInput.closest('tr');
                if (doseStateRow) delete doseStateRow.dataset.doseState;
            }
            }

            // 🔥 Prefetch all dropdowns to avoid slow async delays
            const allProductIds = [...new Set(items.map(item => item.product_id))];
            const { data: allProducts, error: prodError } = await supabaseClient
                .from('products')
                .select('id, product_name, conversion_rate, tax_percent')
                .in('id', allProductIds);

            if (prodError) throw prodError;

            const allBatchIds = [...new Set(items.map(item => item.batch_id))];
            const { data: allBatches, error: batchError } = await supabaseClient
                .from('batches')
                .select('id, batch_number, expiry_date, total_qty, cost_price')
                .in('id', allBatchIds);

            if (batchError) throw batchError;

            const productMap = {};
            allProducts.forEach(p => productMap[p.id] = p);

            const batchMap = {};
            allBatches.forEach(b => batchMap[b.id] = b);

            items.forEach((item, index) => {
                if (index > 0) addPOSRow();

                const currentRows = posTableBody.querySelectorAll('tr');
                const targetRow = currentRows[currentRows.length - 1];
                if (!targetRow) return;

                const itemSelect = targetRow.querySelector('.retail-pos-item');
                const batchSelect = targetRow.querySelector('.retail-pos-batch');
                const qtyInput = targetRow.querySelector('.retail-pos-qty');
                const totalInput = targetRow.querySelector('.retail-pos-total');

                if (itemSelect && item.product_id) {
                    let opt = Array.from(itemSelect.options).find(o => o.value === item.product_id);
                    if (!opt && productMap[item.product_id]) {
                        const newOpt = document.createElement('option');
                        newOpt.value = item.product_id;
                        newOpt.textContent = productMap[item.product_id].product_name;
                        itemSelect.appendChild(newOpt);
                        opt = newOpt;
                    }
                    if (opt) {
                        itemSelect.value = item.product_id;
                        // 🔥 ADDED: this path sets .value directly without
                        // dispatching 'change' (batch/rate are filled in
                        // explicitly below instead), so the search box's
                        // sync-on-change (see the posTableBody 'change'
                        // handler) never fires here -- keep it in sync by hand.
                        const searchInputEl = targetRow.querySelector('.retail-pos-item-search');
                        if (searchInputEl) searchInputEl.value = opt.textContent;
                    }
                }

                if (batchSelect && item.batch_id) {
                    const batch = batchMap[item.batch_id];
                    if (batch) {
                        const expiry = new Date(batch.expiry_date).toLocaleDateString();
                        batchSelect.innerHTML = `<option value="${batch.id}"
                            data-cost="${batch.cost_price}"
                            data-qty="${batch.total_qty}"
                            data-expiry="${expiry}"
                            data-expiry-iso="${batch.expiry_date || ''}">${batch.batch_number} (Exp: ${expiry})</option>`;
                        batchSelect.value = batch.id;

                        const rateInput = targetRow.querySelector('.retail-pos-rate');
                        if (rateInput) rateInput.value = item.rate.toFixed(2);

                        const packInput = targetRow.querySelector('.retail-pos-pack-size');
                        if (packInput) packInput.value = item.pack_size;

                        const expiryInput = targetRow.querySelector('.retail-pos-expiry');
                        if (expiryInput) expiryInput.value = expiry;

                        const taxInput = targetRow.querySelector('.retail-pos-tax');
                        if (taxInput) taxInput.value = item.tax_rate;

                        const daysInput = targetRow.querySelector('.retail-pos-days');
                        if (daysInput) daysInput.value = item.days_supplied || 0;

                        const howToTakeInput = targetRow.querySelector('.retail-pos-how-to-take');
                        if (howToTakeInput) howToTakeInput.value = item.how_to_take || '';
                    }
                }

                if (qtyInput) {
                    qtyInput.value = item.qty || 1;
                    qtyInput.max = item.available_qty || item.qty;
                }

                if (totalInput) totalInput.value = item.total.toFixed(2);
            });

            updateTotals();

            if (toggleHistoryBtn) toggleHistoryBtn.click();
            alert(`✅ Added ${items.length} items from ${sale.sale_id}`);

        } catch (error) {
            console.error('Error adding all items:', error);
            alert('Error adding items: ' + error.message);
        }
    }

    // ============================================
    // POS TABLE LOGIC
    // ============================================
    if (!posTableBody) {
        console.error("❌ retailPosTableBody not found!");
        return;
    }

    // 🔥 ADDED: keep the Days Supply hint/warning live (typing days, or picking another batch)
    posTableBody.addEventListener('input', function (e) {
        if (e.target.classList.contains('retail-pos-days')) updateDaysSupplyHint(e.target.closest('tr'));
    });
    posTableBody.addEventListener('change', function (e) {
        if (e.target.classList.contains('retail-pos-batch') || e.target.classList.contains('retail-pos-days')) {
            updateDaysSupplyHint(e.target.closest('tr'));
        }
    });
    // safety net for values that are set by code (loading/resetting a sale, switching client type)
    setInterval(refreshAllDaysSupplyHints, 1000);

    posTableBody.addEventListener('input', function (e) {
        if (e.target.classList.contains('retail-pos-qty')) {
            const row = e.target.closest('tr');
            const qty = parseInt(e.target.value) || 0;

            const batchSelect = row.querySelector('.retail-pos-batch');
            const selectedBatch = batchSelect?.options[batchSelect.selectedIndex];
            // 🔥 CHANGED: this used to clamp the typed qty back down to
            // whatever's in stock for EVERY client type, the instant it was
            // typed -- before the cashier even says whether this is going
            // to be a completed sale or just a quotation. NHIMA never does
            // quotations (see the "hide Quotation for NHIMA" change below),
            // so blocking right at entry is still correct and unchanged
            // there. Everyone else needs to be able to type a quantity
            // bigger than what's in stock while drafting a quotation --
            // getSaleData() is where that now actually gets enforced,
            // conditionally, based on whether this save is a quotation or
            // a real sale.
            if (currentClientType === 'NHIMA' && selectedBatch && selectedBatch.value) {
                const availableQty = parseInt(selectedBatch.dataset.qty) || 0;
                if (qty > availableQty) {
                    showToast(`Only ${availableQty} units available in this batch`, 'warning');
                    e.target.value = availableQty;
                }
            }

            // Typing a qty into the LAST row also opens a fresh empty row
            // -- this is a fallback alongside the batch-select trigger
            // below (see the '.retail-pos-batch' change handler's
            // comment), for the case where the cashier edits qty by hand
            // BEFORE a batch has been picked. Once the new row exists,
            // this row is no longer last, so further digits typed into it
            // (e.g. "1" -> "10") don't keep spawning extra rows, and if
            // the batch-select trigger already added one, this is a no-op
            // for the same reason.
            if (qty > 0 && row === posTableBody.querySelector('tr:last-child')) {
                addPOSRow();
            }
            updateRowTotal(row);
            updateTotals();
        }

        // 🔥 ADDED: price is now editable (see .retail-pos-rate) -- a manual
        // edit needs to recalculate this row's total and the grand totals
        // the same way a qty edit already does above. updateRowRate() (the
        // function that OVERWRITES this field with the calculated default)
        // only runs when the item or batch selection itself changes, so
        // typing here doesn't get silently reverted.
        if (e.target.classList.contains('retail-pos-rate')) {
            const row = e.target.closest('tr');
            updateRowTotal(row);
            updateTotals();
        }

        // 🔥 ADDED: product search box -- filters productCatalog by product
        // name OR generic name as the cashier types. See renderItemSearchResults().
        if (e.target.classList.contains('retail-pos-item-search')) {
            const row = e.target.closest('tr');
            renderItemSearchResults(row, e.target, e.target.value);
        }
    });

    // Reopen the search panel (with whatever's already typed) when a search
    // box regains focus -- 'focus' doesn't bubble, so this needs its own
    // capture-phase listener rather than living in the delegated handlers
    // above. Select-all on focus so typing immediately replaces the
    // currently-shown product name instead of appending to it.
    posTableBody.addEventListener('focus', function (e) {
        if (e.target.classList.contains('retail-pos-item-search')) {
            e.target.select();
            renderItemSearchResults(e.target.closest('tr'), e.target, e.target.value);
        }
    }, true);

    // ============================================
    // 🔥 ADDED: BUNDLE/KIT PRODUCTS (e.g. "Maternity Pack")
    // ============================================
    // A bundle product has is_bundle=true and a recipe in bundle_components
    // (component_product_id, qty_per_bundle) instead of its own stock. This
    // renders that recipe as a single synthetic batch option so the rest of
    // the POS (rate calc, totals, stock validation, invoice printing) can
    // keep treating it as one ordinary line item -- the only place that
    // needs to know it's a bundle is saveTransaction()'s stock deduction,
    // which explodes it into the real component batches at the very end.
    async function populateBundleBatchOptions(row, productId, product, batchSelect, qtyInput, taxInput) {
        if (!batchSelect) return;
        batchSelect.innerHTML = `<option value="">Select Batch</option>`;

        const { data: anchorBatch, error: anchorErr } = await supabaseClient
            .from('batches')
            .select('id')
            .eq('product_id', productId)
            .eq('batch_number', 'BUNDLE-ANCHOR')
            .maybeSingle();

        if (anchorErr || !anchorBatch) {
            batchSelect.innerHTML = `<option value="">⚠️ Bundle not set up correctly</option>`;
            if (qtyInput) { qtyInput.value = 0; qtyInput.disabled = true; }
            showToast('This bundle is missing its anchor batch -- contact an admin.', 'error');
            return;
        }

        const { data: recipeRows, error: recipeError } = await supabaseClient
            .from('bundle_components')
            .select('component_product_id, qty_per_bundle, products!bundle_components_component_product_id_fkey(product_name)')
            .eq('bundle_product_id', productId);

        if (recipeError) {
            console.error('Bundle recipe fetch error:', recipeError);
            showToast('Error loading bundle recipe: ' + recipeError.message, 'error');
            return;
        }

        if (!recipeRows || recipeRows.length === 0) {
            batchSelect.innerHTML = `<option value="">⚠️ Bundle has no components configured</option>`;
            if (qtyInput) { qtyInput.value = 0; qtyInput.disabled = true; }
            showToast('This bundle has no components set up -- contact an admin.', 'warning');
            return;
        }

        const componentIds = recipeRows.map(r => r.component_product_id);
        const { data: compBatches, error: compBatchErr } = await supabaseClient
            .from('batches')
            .select('id, product_id, total_qty, cost_price, expiry_date')
            .in('product_id', componentIds)
            .gt('total_qty', 0)
            .order('expiry_date', { ascending: true });

        if (compBatchErr) {
            console.error('Bundle component batch fetch error:', compBatchErr);
            showToast('Error loading bundle component stock: ' + compBatchErr.message, 'error');
            return;
        }

        let availableBundles = Infinity;
        let totalCost = 0;
        const recipe = [];

        for (const r of recipeRows) {
            const theseBatches = (compBatches || []).filter(b => b.product_id === r.component_product_id);
            const stockUnits = theseBatches.reduce((sum, b) => sum + (b.total_qty || 0), 0);
            const possible = Math.floor(stockUnits / r.qty_per_bundle);
            availableBundles = Math.min(availableBundles, possible);
            // Cost using the earliest-expiry batch's price -- the one FEFO
            // would actually draw from first. Falls back to 0 if genuinely
            // out of stock; the availableBundles<=0 check below blocks the
            // sale in that case anyway, so this never overstates a real cost.
            const fefoCost = theseBatches.length ? (theseBatches[0].cost_price || 0) : 0;
            totalCost += fefoCost * r.qty_per_bundle;
            recipe.push({
                component_product_id: r.component_product_id,
                component_name: r.products?.product_name || '',
                qty_per_bundle: r.qty_per_bundle
            });
        }
        if (!isFinite(availableBundles)) availableBundles = 0;

        if (availableBundles <= 0) {
            batchSelect.innerHTML = `<option value="">⚠️ No stock available</option>`;
            if (qtyInput) { qtyInput.value = 0; qtyInput.disabled = true; }
            showToast('No stock available -- one or more components of this bundle are out of stock', 'warning');
            return;
        }

        if (qtyInput) { qtyInput.disabled = false; qtyInput.max = ''; }

        let stockLabel = `${availableBundles} packs`;
        if (availableBundles <= 5) stockLabel = `⚠️ ${availableBundles} packs (Low Stock)`;

        const recipeJson = JSON.stringify(recipe).replace(/"/g, '&quot;');

        batchSelect.innerHTML += `
            <option value="${anchorBatch.id}"
                data-cost="${totalCost}"
                data-nhima="${product.nhima_price_fixed || 0}"
                data-pack="1"
                data-tax="${product.tax_percent || 0}"
                data-expiry=""
                data-qty="${availableBundles}"
                data-batch-number="BUNDLE"
                data-is-bundle="1"
                data-bundle-recipe="${recipeJson}">
                Bundle (assembled on sale) - ${stockLabel} @ K${totalCost.toFixed(2)}
            </option>
        `;

        setTimeout(() => {
            batchSelect.value = anchorBatch.id;
            if (taxInput) taxInput.value = product.tax_percent || 0;
            batchSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }, 50);
    }

    // ============================================
    // PRODUCT AND BATCH SELECTION
    // ============================================
    posTableBody.addEventListener('change', async function (e) {
        if (e.target.classList.contains('retail-pos-item')) {
            const row = e.target.closest('tr');
            const productId = e.target.value;
            const batchSelect = row.querySelector('.retail-pos-batch');
            const packInput = row.querySelector('.retail-pos-pack-size');
            const expiryInput = row.querySelector('.retail-pos-expiry');
            const taxInput = row.querySelector('.retail-pos-tax');
            const rateInput = row.querySelector('.retail-pos-rate');
            const qtyInput = row.querySelector('.retail-pos-qty');

            // 🔥 ADDED: keep the visible search box's text in sync with
            // whatever the hidden select's value actually is now -- this
            // single line covers every code path that sets .value and
            // dispatches 'change' on this select (a search-panel pick,
            // quickFillItem(), etc.) without needing to touch each of
            // those call sites separately.
            const searchInputEl = row.querySelector('.retail-pos-item-search');
            if (searchInputEl) {
                searchInputEl.value = productId ? (e.target.options[e.target.selectedIndex]?.text || '') : '';
            }

            if (!productId) {
                if (batchSelect) batchSelect.innerHTML = `<option value="">Select Batch</option>`;
                if (packInput) packInput.value = '';
                if (expiryInput) expiryInput.value = '';
                if (taxInput) taxInput.value = '';
                if (rateInput) rateInput.value = '';
                if (qtyInput) {
                    qtyInput.value = '1';
                    qtyInput.disabled = false;
                    qtyInput.max = '';
                }
                updateTotals();
                return;
            }

            try {
                // Non-critical, fired in parallel -- see stashDoseFormGuess().
                stashDoseFormGuess(row, productId);

                // 🔥 CHANGED: dropped retail_regular_percent / retail_online_percent /
                // retail_staff_percent -- those manual per-product columns are gone.
                // Regular/Online are now computed live from cost via the exponential
                // curve, and Staff from the flat global rate, both in updateRowRate().
                // NHIMA still uses the product's own manually-entered nhima_price_fixed.
                const { data: product, error: prodError } = await supabaseClient
                    .from('products')
                    .select('conversion_rate, tax_percent, nhima_price_fixed, is_bundle')
                    .eq('id', productId)
                    .maybeSingle();

                if (prodError) throw prodError;

                // 🔥 ADDED: bundle/kit products (e.g. "Maternity Pack") carry no
                // stock of their own -- they're a recipe (bundle_components) of
                // real products. Availability and cost are computed live from
                // the components' own batches (earliest-expiry-first, same as a
                // normal sale would draw from), and rendered as ONE synthetic
                // batch option pointing at the bundle's anchor batch row (which
                // exists purely so sale_items.batch_id has something valid to
                // point at -- see that row's own insert comment; it is never
                // read for availability and never decremented at checkout).
                // Everything downstream (getSaleData(), saveTransaction()) reads
                // this exactly like a normal item until stock actually gets
                // deducted, where saveTransaction() explodes it into real
                // component-batch deductions instead.
                if (product.is_bundle) {
                    await populateBundleBatchOptions(row, productId, product, batchSelect, qtyInput, taxInput);
                    return;
                }

                const { data: batches, error: batchError } = await supabaseClient
                    .from('batches')
                    .select(`
                        id,
                        batch_number,
                        expiry_date,
                        total_qty,
                        cost_price
                    `)
                    .eq('product_id', productId)
                    .gt('total_qty', 0)
                    .order('expiry_date', { ascending: true });

                if (batchError) throw batchError;

                if (batchSelect) {
                    batchSelect.innerHTML = `<option value="">Select Batch</option>`;

                    if (batches.length === 0) {
                        batchSelect.innerHTML = `<option value="">⚠️ No stock available</option>`;
                        if (qtyInput) {
                            qtyInput.value = 0;
                            qtyInput.disabled = true;
                        }
                        showToast('No stock available for this product', 'warning');
                        return;
                    }

                    if (qtyInput) {
                        qtyInput.disabled = false;
                        qtyInput.max = '';
                    }

                    // 🔥 FIX (perf): same `innerHTML +=` pattern flagged
                    // elsewhere in this file (see loadNhimaDropdown()'s
                    // comment for the full explanation) -- batches-per-
                    // product is normally small so this was never the main
                    // cause of the POS hang, but building the options
                    // string once instead of appending in a loop is free
                    // and keeps it fast even for a product with a long
                    // batch history.
                    const batchOptionsHtml = batches.map(b => {
                        const expiry = new Date(b.expiry_date).toLocaleDateString();
                        const costPrice = b.cost_price || 0;

                        let stockLabel = `${b.total_qty} units`;
                        if (b.total_qty <= 5) {
                            stockLabel = `⚠️ ${b.total_qty} units (Low Stock)`;
                        }

                        return `
                            <option value="${b.id}"
                                data-cost="${costPrice}"
                                data-nhima="${product.nhima_price_fixed || 0}"
                                data-pack="${product.conversion_rate || 1}"
                                data-tax="${product.tax_percent || 0}"
                                data-expiry="${expiry}"
                                data-expiry-iso="${b.expiry_date || ''}"
                                data-qty="${b.total_qty}"
                                data-batch-number="${b.batch_number}">
                                ${b.batch_number} (Exp: ${expiry}) - ${stockLabel} @ K${costPrice.toFixed(2)}
                            </option>
                        `;
                    }).join('');
                    batchSelect.innerHTML += batchOptionsHtml;

                    if (batches.length > 0) {
                        setTimeout(() => {
                            batchSelect.value = batches[0].id;
                            if (taxInput) taxInput.value = product.tax_percent || 0;
                            // 🔥 FIX: setting .value programmatically does NOT fire a
                            // 'change' event, so this auto-pick of the first batch used
                            // to silently skip the "auto-add next row" logic that only
                            // ran on a manual batch selection (see the 'change' handler
                            // on .retail-pos-batch below). That's exactly the real-world
                            // case: most products only have one batch, it gets
                            // auto-selected here, qty is already defaulted to 1, and
                            // nothing is ever "changed" by hand -- so no second row ever
                            // appeared even though the item was fully entered. Dispatching
                            // a real 'change' event routes through that same handler
                            // (rate/total/new-row all in one place) instead of duplicating
                            // it here.
                            batchSelect.dispatchEvent(new Event('change', { bubbles: true }));
                        }, 50);
                    }
                }
            } catch (err) {
                console.error("Error fetching product data:", err);
                showToast('Error loading product data: ' + err.message, 'error');
            }
        }

        if (e.target.classList.contains('retail-pos-batch')) {
            const row = e.target.closest('tr');
            const qtyInput = row.querySelector('.retail-pos-qty');
            const selectedBatch = e.target.options[e.target.selectedIndex];

            if (qtyInput && selectedBatch && selectedBatch.value) {
                const availableQty = parseInt(selectedBatch.dataset.qty) || 0;
                const requestedQty = parseInt(qtyInput.value) || 1;

                if (requestedQty > availableQty) {
                    showToast(`Only ${availableQty} units available in this batch`, 'warning');
                    qtyInput.value = availableQty;
                }
                qtyInput.max = availableQty;
            }

            updateRowRate(row);
            updateRowTotal(row);
            updateTotals();

            // 🔥 RE-ADDED (by request, replacing F3): a valid batch pick on
            // the LAST row now opens a fresh empty row -- this is what
            // actually fixes "qty of 1 doesn't open a new row". Every new
            // row's qty starts pre-filled at 1 (see addPOSRow()), so if a
            // cashier is happy with the default 1 and never types into the
            // qty field at all, the qty 'input' listener below never fires
            // for that row -- there's simply no keystroke to trigger it.
            // Batch selection, on the other hand, always happens once an
            // item is actually being added to the row (either picked by
            // hand, or auto-picked for a single-batch product/bundle via
            // the dispatched 'change' event above/in populateBundleBatchOptions),
            // so it's a reliable "this row now has a real, priced item in
            // it" signal regardless of whether qty was ever touched.
            // Guarded to the LAST row and a real batch (not the "Select
            // Batch"/warning placeholder options) so re-selecting a batch
            // on an earlier row, or landing on a "No stock" placeholder,
            // never spawns extra rows.
            if (selectedBatch && selectedBatch.value && row === posTableBody.querySelector('tr:last-child')) {
                addPOSRow();
            }
        }
    });

    // Remove row handler
    posTableBody.addEventListener('click', function (e) {
        if (e.target.closest('.retail-remove-btn')) {
            const rows = posTableBody.querySelectorAll('tr');
            if (rows.length > 1) {
                e.target.closest('tr').remove();
                updateTotals();
            } else {
                alert('You must have at least one item.');
            }
        }
    });

    // ============================================
    // ADD POS ROW
    // ============================================
    function addPOSRow() {
        const template = document.querySelector('.retail-pos-row');
        if (!template) {
            console.error("❌ retail-pos-row template missing!");
            return;
        }

        const newRow = template.cloneNode(true);
        newRow.classList.remove('retail-pos-row');
        // 🔥 FIX: THE actual cause of "the Dose/Frequency field fills in
        // randomly" -- cloneNode(true) copies the template row's DATA
        // ATTRIBUTES too, including data-dose-state (see the Dosage
        // Instructions modal's openDoseModal()/doseApplyBtn handler
        // above), which holds whatever structured dose was last built on
        // the template row (qty/times/food/route/note). The visible text
        // box was already being blanked below, so this looked empty --
        // but reopening the Dose modal on this "new" row silently
        // restored that leftover state from a completely different
        // medicine, and applying it wrote its sentence into how_to_take.
        // resetPOSTable() already deletes this same dataset key for
        // exactly this reason; addPOSRow() -- the function that actually
        // creates every row after the first -- never did.
        delete newRow.dataset.doseState;

        const itemSelect = newRow.querySelector('.retail-pos-item');
        const searchInput = newRow.querySelector('.retail-pos-item-search');
        const batchSelect = newRow.querySelector('.retail-pos-batch');
        const packInput = newRow.querySelector('.retail-pos-pack-size');
        const expiryInput = newRow.querySelector('.retail-pos-expiry');
        const taxInput = newRow.querySelector('.retail-pos-tax');
        const rateInput = newRow.querySelector('.retail-pos-rate');
        const qtyInput = newRow.querySelector('.retail-pos-qty');
        const totalInput = newRow.querySelector('.retail-pos-total');
        const daysInput = newRow.querySelector('.retail-pos-days');
        const howToTakeInput = newRow.querySelector('.retail-pos-how-to-take');

        if (itemSelect) {
            itemSelect.value = '';
            loadProductDropdownsForRow(itemSelect);
        }
        if (searchInput) searchInput.value = '';
        if (batchSelect) batchSelect.innerHTML = `<option value="">Select Batch</option>`;
        if (packInput) packInput.value = '';
        if (expiryInput) expiryInput.value = '';
        if (taxInput) taxInput.value = '';
        if (rateInput) rateInput.value = '';
        if (qtyInput) {
            qtyInput.value = '1';
            qtyInput.disabled = false;
            qtyInput.max = '';
        }
        if (totalInput) totalInput.value = '';
        if (daysInput) daysInput.value = '0';
        if (howToTakeInput) howToTakeInput.value = '';

        posTableBody.appendChild(newRow);
        updateItemCountBadge();
        // 🔥 ADDED: return the new row so callers (the batch-select and
        // qty-input auto-add triggers, the "+ Add Item" button) can focus
        // it / scroll it into view without having to re-query the table
        // for "whichever row is now last".
        return newRow;
    }

    // ============================================
    // HELPER FUNCTIONS
    // ============================================
    async function loadProductDropdowns() {
        const selects = document.querySelectorAll('.retail-pos-item');
        try {
            const { data: products, error } = await supabaseClient
                .from('products')
                .select('id, product_name, generic_name_id, is_bundle')
                .order('product_name');

            if (error) throw error;

            // 🔥 ADDED: resolve generic names for the search box -- same
            // two-query pattern (fetch products, then look up their
            // generic_name_id set in one batch) already used by the
            // Purchase module's product search, rather than relying on a
            // PostgREST embedded select.
            const genericIds = [...new Set((products || []).map(p => p.generic_name_id).filter(Boolean))];
            let genericMap = {};
            if (genericIds.length > 0) {
                const { data: generics, error: genError } = await supabaseClient
                    .from('generic_names')
                    .select('id, name')
                    .in('id', genericIds);
                if (!genError && generics) {
                    generics.forEach(g => { genericMap[g.id] = g.name; });
                }
            }

            productCatalog = (products || []).map(p => ({
                id: p.id,
                product_name: p.product_name,
                generic_name: genericMap[p.generic_name_id] || '',
                is_bundle: !!p.is_bundle
            }));

            // 🔥 FIX (perf): this used to append one <option> at a time via
            // `select.innerHTML += ...` inside the loop below -- each `+=`
            // re-serializes and re-parses EVERY option already added before
            // it, so building a ~500-product list this way is O(n²) and
            // visibly freezes the tab. Same root cause (and same fix) as
            // loadNhimaDropdown()/loadPhoneDropdown() below, which are the
            // much bigger offenders (1,200-1,300+ rows each, loaded on every
            // POS page visit). Building the full HTML string once, in an
            // array, and assigning innerHTML a single time produces the
            // EXACT same markup, just without the repeated reflow.
            const optionsHtml = products.map(p => {
                // 🔥 ADDED: data-generic, so getSaleData() can capture the
                // Generic Name straight off the selected option -- needed
                // for the new A4 invoice's Generic Name column (see
                // buildInvoiceHTML() below). Escaped for the attribute
                // (a generic name is text content elsewhere in this file,
                // but here it sits inside a double-quoted HTML attribute,
                // which a literal " in the name would otherwise break).
                const generic = (genericMap[p.generic_name_id] || '').replace(/"/g, '&quot;');
                return `<option value="${p.id}" data-generic="${generic}">${p.product_name}${p.is_bundle ? ' 📦 (Bundle)' : ''}</option>`;
            }).join('');

            document.querySelectorAll('.retail-pos-item').forEach(select => {
                setProductOptionsKeepingValue(select, optionsHtml);
            });
        } catch (e) {
            console.warn("Could not load products:", e);
        }
    }

    async function loadProductDropdownsForRow(select) {
        if (!select) return;
        try {
            // 🔥 CHANGED: reuse the shared productCatalog (loaded once by
            // loadProductDropdowns()) instead of re-querying the DB for
            // every single row -- a new row's select needs the exact same
            // full product list every time, so there's nothing per-row to
            // actually fetch. Falls back to a fresh load only if the cache
            // hasn't been populated yet (e.g. this runs before the initial
            // background load finishes).
            if (!productCatalog.length) {
                await ensureProductCatalog();
            }

            // 🔥 FIX (perf): build the full options string once instead of
            // one `select.innerHTML += ...` per product -- see the matching
            // comment in loadProductDropdowns() above. This runs every time
            // a cashier adds a new line item to a sale, so it's worth
            // keeping fast even though productCatalog is cached.
            const optionsHtml = productCatalog.map(p => {
                // 🔥 ADDED: data-generic -- see the matching comment in
                // loadProductDropdowns() above.
                const generic = (p.generic_name || '').replace(/"/g, '&quot;');
                return `<option value="${p.id}" data-generic="${generic}">${p.product_name}</option>`;
            }).join('');
            setProductOptionsKeepingValue(select, optionsHtml);
        } catch (e) {
            console.warn("Could not load products for row:", e);
        }
    }

    // ============================================
    // 🔥 ADDED: PRODUCT SEARCH BOX (search by product name OR generic name)
    // ============================================
    // The panel is a single shared element appended to <body> once (not
    // nested inside .pos-items-table-wrap, which has overflow-x:auto -- per
    // spec that forces overflow-y:auto too, so an absolutely-positioned
    // dropdown nested in there would get clipped the moment it needed to
    // extend below the table). Positioned with getBoundingClientRect() under
    // whichever row's search box is currently focused, closed on scroll/
    // resize/outside-click rather than re-tracked, since it's only ever open
    // for the few seconds it takes to search and pick.
    let searchPanelRow = null;
    let searchPanelInput = null; // the search box the panel is currently attached to

    // Scrolls ONLY the dropdown panel so `el` is visible. (el.scrollIntoView()
    // also scrolls the whole page when the panel reaches the bottom of the
    // screen -- and that page scroll used to close the dropdown.)
    function scrollPanelChildIntoView(panel, el) {
        if (!panel || !el) return;
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;
        if (top < panel.scrollTop) panel.scrollTop = top;
        else if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
    }

    // Places a fixed dropdown under its input, or ABOVE it when there is not
    // enough room below, and caps its height to the space that is really
    // available so it never runs off the bottom of the screen.
    function placeDropdownPanel(panel, input, minWidth) {
        const rect = input.getBoundingClientRect();
        const vh = window.innerHeight;
        const gap = 4, margin = 8, preferred = 260;
        const below = vh - rect.bottom - gap - margin;
        const above = rect.top - gap - margin;
        panel.style.left = `${Math.round(rect.left)}px`;
        panel.style.width = `${Math.max(minWidth, Math.round(rect.width))}px`;
        if (below < 170 && above > below) {
            panel.style.maxHeight = `${Math.max(100, Math.min(preferred, above))}px`;
            panel.style.top = 'auto';
            panel.style.bottom = `${Math.round(vh - rect.top + gap)}px`;
        } else {
            panel.style.maxHeight = `${Math.max(100, Math.min(preferred, below))}px`;
            panel.style.bottom = 'auto';
            panel.style.top = `${Math.round(rect.bottom + gap)}px`;
        }
    }
    // 🔥 ADDED: keyboard-nav state for the panel -- which rows currently
    // matched the query, and which one is highlighted (Down/Up moves this,
    // Enter/Tab picks it). Kept at module scope alongside searchPanelRow
    // since only one panel is ever open at a time.
    let searchPanelMatches = [];
    let searchPanelHighlightIndex = -1;

    function getOrCreateSearchPanel() {
        let panel = document.getElementById('retailItemSearchPanel');
        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'retailItemSearchPanel';
            panel.style.cssText = 'display:none; position:fixed; z-index:2000; background:white; border:1px solid #e2e8f0; border-radius:8px; box-shadow:0 12px 28px rgba(15,23,42,0.18); max-height:260px; overflow-y:auto; overscroll-behavior:contain; font-size:0.82rem;';
            document.body.appendChild(panel);
        }
        return panel;
    }

    function hideItemSearchPanel() {
        const panel = document.getElementById('retailItemSearchPanel');
        if (panel) panel.style.display = 'none';
        searchPanelRow = null;
        searchPanelInput = null;
        searchPanelMatches = [];
        searchPanelHighlightIndex = -1;
    }

    function positionItemSearchPanel(panel, input) {
        placeDropdownPanel(panel, input, 240);
    }

    // 🔥 ADDED: split out from renderItemSearchResults() so ArrowUp/ArrowDown
    // can just re-paint the highlight without re-filtering productCatalog
    // on every keypress.
    function renderItemSearchResultsHtml(panel) {
        const keepScroll = panel.scrollTop; // re-painting must not jump the list back to the top
        if (searchPanelMatches.length === 0) {
            panel.innerHTML = `<div style="padding:10px 12px; color:#94a3b8;">No matching products.</div>`;
        } else {
            panel.innerHTML = searchPanelMatches.map((p, i) => `
                <div class="retail-item-search-result" data-index="${i}" data-id="${p.id}" style="padding:8px 12px; cursor:pointer; border-bottom:1px solid #f1f5f9; ${i === searchPanelHighlightIndex ? 'background:#eff6ff;' : ''}">
                    <div style="font-weight:600; color:#0f172a;">${p.product_name}${p.is_bundle ? ' 📦' : ''}</div>
                    ${p.generic_name ? `<div style="font-size:0.72rem; color:#94a3b8;">${p.generic_name}</div>` : ''}
                </div>
            `).join('');
        }
        panel.scrollTop = keepScroll;
    }

    function scrollItemSearchHighlightIntoView(panel) {
        const el = panel.querySelector(`.retail-item-search-result[data-index="${searchPanelHighlightIndex}"]`);
        scrollPanelChildIntoView(panel, el);
    }

    function renderItemSearchResults(row, input, query) {
        if (!row) return;
        const panel = getOrCreateSearchPanel();
        searchPanelRow = row;
        searchPanelInput = input;

        const term = query.trim().toLowerCase();
        const matches = term
            ? productCatalog.filter(p =>
                p.product_name.toLowerCase().includes(term) ||
                (p.generic_name && p.generic_name.toLowerCase().includes(term))
            ).slice(0, 30)
            : productCatalog.slice(0, 30);

        searchPanelMatches = matches;
        // 🔥 ADDED: first result starts highlighted so an immediate
        // Enter/Tab (without ever touching the mouse) picks the top match.
        searchPanelHighlightIndex = matches.length ? 0 : -1;

        renderItemSearchResultsHtml(panel);
        positionItemSearchPanel(panel, input);
        panel.style.display = 'block';
    }

    // Picking a result just drives the hidden <select> exactly like a
    // native option pick would -- same value assignment, same 'change'
    // event -- so batch loading / rate calc / everything downstream runs
    // completely unchanged.
    function selectItemSearchResult(productId) {
        if (!searchPanelRow) return;
        const select = searchPanelRow.querySelector('.retail-pos-item');
        if (select) {
            select.value = productId;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        hideItemSearchPanel();
    }

    // 🔥 ADDED: pick whichever result is currently highlighted (used by
    // Enter and Tab). Returns false (does nothing) if the panel has no
    // matches -- e.g. an empty query with no products loaded yet -- so the
    // caller knows whether to let the key's default behavior continue.
    function selectHighlightedItemSearchResult() {
        if (searchPanelHighlightIndex < 0 || !searchPanelMatches[searchPanelHighlightIndex]) return false;
        selectItemSearchResult(searchPanelMatches[searchPanelHighlightIndex].id);
        return true;
    }

    // mousedown (not click) + preventDefault so the search input never
    // blurs before the pick registers -- the classic combobox gotcha.
    document.addEventListener('mousedown', function (e) {
        const panel = document.getElementById('retailItemSearchPanel');
        if (!panel || panel.style.display === 'none') return;
        const result = e.target.closest('.retail-item-search-result');
        if (result) {
            e.preventDefault();
            selectItemSearchResult(result.dataset.id);
            return;
        }
        if (!e.target.closest('#retailItemSearchPanel') && !e.target.classList.contains('retail-pos-item-search')) {
            hideItemSearchPanel();
        }
    });

    // 🔥 ADDED: keyboard navigation for the product search panel -- Down/Up
    // moves the highlight, Enter picks it (and stays put), Tab picks it
    // too but WITHOUT preventDefault so focus still naturally advances to
    // whatever field comes next (the hidden <select> itself is display:none
    // and so never receives Tab focus), Escape closes the panel. Delegated
    // on posTableBody (like the other item-search listeners) since rows
    // are added/removed dynamically.
    posTableBody.addEventListener('keydown', function (e) {
        if (!e.target.classList.contains('retail-pos-item-search')) return;
        const panel = document.getElementById('retailItemSearchPanel');
        const isOpen = panel && panel.style.display !== 'none' && searchPanelRow === e.target.closest('tr');
        if (!isOpen) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!searchPanelMatches.length) return;
            searchPanelHighlightIndex = Math.min(searchPanelHighlightIndex + 1, searchPanelMatches.length - 1);
            renderItemSearchResultsHtml(panel);
            scrollItemSearchHighlightIntoView(panel);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!searchPanelMatches.length) return;
            searchPanelHighlightIndex = Math.max(searchPanelHighlightIndex - 1, 0);
            renderItemSearchResultsHtml(panel);
            scrollItemSearchHighlightIntoView(panel);
        } else if (e.key === 'Enter') {
            if (selectHighlightedItemSearchResult()) e.preventDefault();
        } else if (e.key === 'Tab') {
            selectHighlightedItemSearchResult();
        } else if (e.key === 'Escape') {
            hideItemSearchPanel();
        }
    });

    if (!window.__retailPosDocListenersAttached) {
        // The dropdown used to CLOSE on every scroll event -- including its own
        // internal scrolling and the page scroll caused by arrow-key navigation
        // near the bottom of the screen, which is why it vanished at the last
        // visible row and when scrolling down. Now: scrolling inside the panel
        // is ignored, and page scrolling just keeps the panel attached to its
        // search box (it closes only if that box scrolls out of view).
        const followItemSearchInput = (e) => {
            const panel = document.getElementById('retailItemSearchPanel');
            if (!panel || panel.style.display === 'none') return;
            if (e && e.target && e.target.nodeType === 1 && panel.contains(e.target)) return;
            if (!searchPanelInput || !document.body.contains(searchPanelInput)) { hideItemSearchPanel(); return; }
            const r = searchPanelInput.getBoundingClientRect();
            if (r.bottom < 0 || r.top > window.innerHeight) { hideItemSearchPanel(); return; }
            positionItemSearchPanel(panel, searchPanelInput);
        };
        window.addEventListener('scroll', followItemSearchInput, true);
        window.addEventListener('resize', () => followItemSearchInput());
    }

    // 🔥 FIX: THE actual cause of "typing a real, saved NHIMA number shows
    // No matches" -- this and loadPhoneDropdown() below were plain
    // .select() queries with no .range()/.limit(), so PostgREST/Supabase
    // silently capped the result at its default page size (1000 rows).
    // nhima_members alone already has 1274+ rows, and it only grows, so
    // any member sorted past row 1000 (alphabetically/numerically, by
    // nhima_number) simply never made it into the <select>'s options at
    // all -- the searchable combobox built on top of it (initSearchableSelect,
    // see liveOptions() further down) only ever filters whatever options
    // are ACTUALLY on the element, so a missing option is a guaranteed
    // "No matches.", no matter how correctly the number is typed. This
    // pages through the full table instead of trusting a single request
    // to return everything.
    async function fetchAllRows(table, column) {
        const pageSize = 1000;
        let from = 0;
        let all = [];
        while (true) {
            const { data, error } = await supabaseClient
                .from(table)
                .select(column)
                .order(column)
                .range(from, from + pageSize - 1);

            if (error) throw error;
            all = all.concat(data || []);
            if (!data || data.length < pageSize) break;
            from += pageSize;
        }
        return all;
    }

    async function loadNhimaDropdown() {
        const select = document.getElementById('retailNhimaNumber');
        if (!select) return;
        try {
            const data = await fetchAllRows('nhima_members', 'nhima_number');

            // 🔥 FIX (perf): THE main cause of "POS hangs for a bit after
            // opening" -- this used to append one <option> at a time via
            // `select.innerHTML += ...`, and nhima_members already has
            // 1,300+ rows (growing every day). Each `+=` re-serializes and
            // re-parses EVERY option already added before it, so building
            // this list was O(n²) -- roughly a million redundant operations
            // at current row counts -- and froze the tab for a few seconds
            // on every single POS visit (this runs unconditionally at
            // init, see the Promise.all a few hundred lines up). Building
            // the options string once, in an array, and assigning
            // innerHTML a single time produces the EXACT same dropdown,
            // same values, same order -- just without the repeated reflow.
            const optionsHtml = data.map(m => `<option value="${m.nhima_number}">${m.nhima_number}</option>`).join('');
            select.innerHTML = `<option value="">Select NHIMA</option>` + optionsHtml;
        } catch (e) {
            console.warn("Could not load NHIMA members:", e);
        }
    }

    async function loadPhoneDropdown() {
        const select = document.getElementById('retailRegPhone');
        if (!select) return;
        try {
            const data = await fetchAllRows('customers', 'phone');

            // 🔥 FIX (perf): same O(n²) `innerHTML +=` issue as
            // loadNhimaDropdown() above, on the ~1,200+ row customers
            // list -- see that comment for the full explanation. Same
            // fix: build the options string once, assign it once.
            const optionsHtml = data.map(c => `<option value="${c.phone}">${c.phone}</option>`).join('');
            select.innerHTML = `<option value="">Select Phone</option>` + optionsHtml;
        } catch (e) {
            console.warn("Could not load customers:", e);
        }
    }

    // ============================================
    // 🔥 ADDED: SEARCHABLE COMBOBOX for plain native <select>s (NHIMA
    // Number, Regular Phone Number) -- mirrors the product-search box
    // above (visible text input in front of a hidden <select>, floating
    // results panel, mousedown-to-pick, Down/Up/Enter/Tab/Escape), but
    // does PREFIX (startsWith) matching instead of substring -- narrows
    // one digit at a time as the cashier types, instead of the old plain
    // <select> which relied on the browser's own inconsistent typeahead
    // across a very long list of numbers ("looking for every number at
    // once"). Reads the option list live off the underlying <select> each
    // time the panel opens, so it always reflects whatever
    // loadNhimaDropdown()/loadPhoneDropdown() most recently populated --
    // no separate cache to keep in sync.
    // ============================================
    // 🔥 ADDED: optional `normalize` -- by default the match term is just
    // lowercased (exact prefix match, e.g. NHIMA numbers, which are stored
    // as plain digit strings and match exactly what's typed). Phone
    // numbers need something smarter: they're stored as
    // "+260771248060" (country code included), but a cashier naturally
    // types "0771...", "771..." or "260771..." -- none of which are a
    // literal prefix of the stored value, so plain startsWith() would
    // silently never match. normalizePhoneForMatch() below strips
    // everything down to a comparable "core" digit string on both sides.
    function normalizePhoneForMatch(raw) {
        let digits = (raw || '').replace(/\D/g, '');
        if (digits.startsWith('260')) digits = digits.slice(3);
        else if (digits.startsWith('0')) digits = digits.slice(1);
        return digits;
    }

    function initSearchableSelect({ searchInputId, selectId, panelId, normalize, matchMode }) {
        const searchInput = document.getElementById(searchInputId);
        const select = document.getElementById(selectId);
        if (!searchInput || !select) return;
        const normalizeFn = normalize || (v => (v || '').toLowerCase());
        // 🔥 'prefix' (default) = must start with what's typed -- fine for
        // NHIMA numbers, which are always typed/read from the first digit.
        // 'contains' = the typed digits can appear ANYWHERE in the
        // (normalized) number -- phone numbers need this: a cashier often
        // remembers the middle/last digits of a number rather than always
        // starting from the very first one, and it still narrows correctly
        // as more digits are typed (each extra digit only keeps numbers
        // that still contain the longer string, so typing "123" then "4"
        // narrows from "contains 123" down to "contains 1234", never
        // resets).
        const mode = matchMode || 'prefix';

        let panel = document.getElementById(panelId);
        if (!panel) {
            panel = document.createElement('div');
            panel.id = panelId;
            panel.style.cssText = 'display:none; position:fixed; z-index:2000; background:white; border:1px solid #e2e8f0; border-radius:8px; box-shadow:0 12px 28px rgba(15,23,42,0.18); max-height:260px; overflow-y:auto; overscroll-behavior:contain; font-size:0.82rem;';
            document.body.appendChild(panel);
        }

        let matches = [];
        let highlightIndex = -1;

        function liveOptions() {
            return Array.from(select.options).filter(o => o.value !== '').map(o => o.value);
        }

        function position() {
            placeDropdownPanel(panel, searchInput, 180);
        }

        function render() {
            const keepScroll = panel.scrollTop;
            if (matches.length === 0) {
                panel.innerHTML = `<div style="padding:10px 12px; color:#94a3b8;">No matches.</div>`;
                return;
            }
            panel.innerHTML = matches.map((v, i) => `
                <div class="searchable-select-result" data-index="${i}" data-value="${v}" style="padding:8px 12px; cursor:pointer; border-bottom:1px solid #f1f5f9; ${i === highlightIndex ? 'background:#eff6ff;' : ''}">${v}</div>
            `).join('');
            panel.scrollTop = keepScroll;
        }

        function scrollHighlightIntoView() {
            const el = panel.querySelector(`.searchable-select-result[data-index="${highlightIndex}"]`);
            scrollPanelChildIntoView(panel, el);
        }

        function hide() {
            panel.style.display = 'none';
            matches = [];
            highlightIndex = -1;
        }

        function show(query) {
            const term = normalizeFn(query.trim());
            const all = liveOptions();
            matches = (term
                ? all.filter(v => {
                    const nv = normalizeFn(v);
                    return mode === 'contains' ? nv.includes(term) : nv.startsWith(term);
                })
                : all
            ).slice(0, 30);
            highlightIndex = matches.length ? 0 : -1;
            render();
            position();
            panel.style.display = 'block';
        }

        function commit(value) {
            select.value = value;
            // 🔥 Set the visible text directly here rather than relying
            // solely on the 'change' listener below -- see that
            // listener's comment for why it now skips updating while this
            // input is focused.
            searchInput.value = value || '';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            hide();
        }

        function selectHighlighted() {
            if (highlightIndex < 0 || !matches[highlightIndex]) return false;
            commit(matches[highlightIndex]);
            return true;
        }

        searchInput.addEventListener('focus', () => {
            searchInput.select();
            show(searchInput.value);
        });
        searchInput.addEventListener('input', () => show(searchInput.value));
        searchInput.addEventListener('keydown', (e) => {
            if (panel.style.display === 'none') return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!matches.length) return;
                highlightIndex = Math.min(highlightIndex + 1, matches.length - 1);
                render();
                scrollHighlightIntoView();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!matches.length) return;
                highlightIndex = Math.max(highlightIndex - 1, 0);
                render();
                scrollHighlightIntoView();
            } else if (e.key === 'Enter') {
                if (selectHighlighted()) e.preventDefault();
            } else if (e.key === 'Tab') {
                selectHighlighted();
            } else if (e.key === 'Escape') {
                hide();
            }
        });

        // mousedown (not click) + preventDefault so the search input never
        // blurs before the pick registers.
        document.addEventListener('mousedown', (e) => {
            if (panel.style.display === 'none') return;
            const result = e.target.closest(`#${panelId} .searchable-select-result`);
            if (result) {
                e.preventDefault();
                commit(result.dataset.value);
                return;
            }
            if (!e.target.closest(`#${panelId}`) && e.target !== searchInput) {
                hide();
            }
        });

        const followSearchInput = (e) => {
            if (panel.style.display === 'none') return;
            if (e && e.target && e.target.nodeType === 1 && panel.contains(e.target)) return; // its own scrolling
            const r = searchInput.getBoundingClientRect();
            if (r.bottom < 0 || r.top > window.innerHeight) { hide(); return; }
            position();
        };
        window.addEventListener('scroll', followSearchInput, true);
        window.addEventListener('resize', () => followSearchInput());

        // 🔥 THE ACTUAL BUG behind "typing resets after a pause": this
        // listener used to unconditionally overwrite the visible search
        // text on EVERY 'change' from the underlying select -- including
        // one dispatched by the queue bridge's pollForOptionAndSelect(),
        // which retries every 300ms for up to ~4.5s after a patient is
        // called in to auto-fill their NHIMA/phone number. If a cashier
        // was mid-search for a DIFFERENT person during that same window
        // (very common -- calling a patient in is usually the first thing
        // that happens before billing), the poll's eventual match would
        // silently stomp whatever they'd already typed, making it look
        // like the search "started over". Now this only auto-syncs when
        // the search box does NOT currently have focus -- i.e. only for
        // background/programmatic updates (loadSaleForEdit(), the "+"
        // add-new-member/customer flows, the queue bridge) that happen
        // while the cashier isn't actively typing here. A pick the
        // cashier makes THEMSELVES (click or keyboard) still updates
        // instantly via commit() above, regardless of focus.
        select.addEventListener('change', () => {
            if (document.activeElement === searchInput) return;
            searchInput.value = select.value || '';
        });

        // Reflect whatever the select already holds at init time (e.g. if
        // it was populated before this ran).
        searchInput.value = select.value || '';
    }

    initSearchableSelect({ searchInputId: 'retailNhimaNumberSearch', selectId: 'retailNhimaNumber', panelId: 'retailNhimaSearchPanel' });
    // 🔥 Phone numbers in the `customers` table are stored with the
    // "+260" country code (confirmed via the actual data), so this one
    // needs normalizePhoneForMatch() -- plain prefix matching on the raw
    // string would never match how a cashier actually types a number.
    // 🔥 CHANGED BACK to 'prefix' -- confirmed with the user they want
    // matching from the number's actual starting point (i.e. the start of
    // the LOCAL number, after normalizePhoneForMatch() strips the +260
    // country code / leading 0), not "contains these digits anywhere".
    // Typing "123" then "4" still narrows correctly with prefix matching,
    // since both searches read the input's full current value each
    // keystroke -- "123" matches local numbers starting 123…, "1234"
    // matches local numbers starting 1234…, a strict subset of the first.
    initSearchableSelect({ searchInputId: 'retailRegPhoneSearch', selectId: 'retailRegPhone', panelId: 'retailRegPhoneSearchPanel', normalize: normalizePhoneForMatch });

    function generateNextSaleId() {
        // 🔥 FIX: a fresh generated invoice number means this is a NEW sale
        // from here on, not an edit of an existing one -- clear the edit
        // tracker so Save inserts instead of updating. Covers the Reset
        // button, the client-type toggle, the post-save form reset, and
        // convertQuotationToInvoice() (which deliberately calls this right
        // after loadSaleForEdit() to turn a loaded quotation into a
        // brand-new invoice instead of editing it in place).
        editingSaleDbId = null;

        const display = document.getElementById('saleIdDisplay');
        const invoiceDisplay = document.getElementById('invoiceNumber');
        if (!display) return;

        const date = new Date();
        const year = date.getFullYear();
        const timestamp = Date.now().toString().slice(-6);
        const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
        // 🔥 CHANGED: uses the prefix for whichever client sub-type is
        // currently selected (falls back to Regular if none yet) instead
        // of always the one generic invoice_prefix.
        const saleId = `${getRetailPrefix(currentClientType)}-${year}-${timestamp}-${random}`;

        display.textContent = `Invoice #: ${saleId}`;
        if (invoiceDisplay) invoiceDisplay.value = saleId;
    }

    function updateDateTime() {
        const now = new Date();
        const dateTimeStr = now.toLocaleString('en-ZM', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true
        });
        if (invoiceDateTime) invoiceDateTime.value = dateTimeStr;
    }

    // ============================================
    // UPDATE ROW FUNCTIONS
    // ============================================
    // ============================================
    // 🔥 ADDED: NHIMA DAYS SUPPLY -- expiry warning + next collection date
    // ============================================
    // NHIMA dispenses by DAYS SUPPLY. On an NHIMA sale, for each row with a
    // Days Supply entered:
    //   * if the chosen batch expires BEFORE that many days from today, a
    //     warning is shown under the Days Supply box (it does not block the
    //     sale);
    //   * the NEXT COLLECTION DATE is shown: invoice date + (days - 3), but
    //     never earlier than the invoice date. It is also saved on each item
    //     (item.next_collection) and printed on the invoice.
    const NHIMA_COLLECTION_BUFFER_DAYS = 3;
    const DAY_MS = 24 * 60 * 60 * 1000;

    function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
    function isoDate(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function parseIsoDate(str) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(str || ''));
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    }
    function formatCollectionDate(d) {
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    // base = the invoice date (a Date); returns a Date or null
    function nextCollectionDate(days, base) {
        days = parseInt(days) || 0;
        if (days <= 0 || !base || isNaN(base.getTime())) return null;
        const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
        d.setDate(d.getDate() + Math.max(days - NHIMA_COLLECTION_BUFFER_DAYS, 0));
        return d;
    }

    (function addDaysSupplyStyle() {
        if (document.getElementById('daysSupplyStyle')) return;
        const st = document.createElement('style');
        st.id = 'daysSupplyStyle';
        st.textContent = '.days-supply-hint { margin-top: 4px; font-size: 0.72rem; line-height: 1.3; font-weight: 600; white-space: normal; min-width: 150px; }' +
            '.days-supply-hint.ok { color: #15803d; }' +
            '.days-supply-hint.warn { background: #fff7ed; border: 1px solid #fb923c; color: #9a3412; border-radius: 6px; padding: 4px 6px; }' +
            'tr.days-expiry-warning { background: #fffbf5; }' +
            'tr.days-expiry-warning .retail-pos-days { border-color: #fb923c !important; }';
        document.head.appendChild(st);
    })();

    function updateDaysSupplyHint(row) {
        if (!row) return;
        const daysInput = row.querySelector('.retail-pos-days');
        if (!daysInput) return;

        let text = '', cls = '', warning = false;
        const days = parseInt(daysInput.value) || 0;
        const batchSelect = row.querySelector('.retail-pos-batch');
        const selected = batchSelect ? batchSelect.options[batchSelect.selectedIndex] : null;

        if (currentClientType === 'NHIMA' && days > 0) {
            const today = startOfToday();
            const next = nextCollectionDate(days, today);
            let expiry = null;
            if (selected && selected.value) {
                expiry = parseIsoDate(selected.dataset.expiryIso);
                if (!expiry && selected.dataset.expiry) { const t = new Date(selected.dataset.expiry); if (!isNaN(t.getTime())) expiry = t; }
            }
            const supplyEnd = new Date(today.getTime() + days * DAY_MS);
            if (expiry && expiry < supplyEnd) {
                const left = Math.round((expiry - today) / DAY_MS);
                text = left < 0
                    ? `\u26A0 This batch has already expired (${formatCollectionDate(expiry)}).`
                    : `\u26A0 This batch expires in ${left} day${left === 1 ? '' : 's'} (${formatCollectionDate(expiry)}) \u2014 before the ${days} days supply ends. Choose a later batch or reduce the days.`;
                cls = 'warn'; warning = true;
                if (next) text += `<br><span style="color:#15803d">Next collection: ${formatCollectionDate(next)}</span>`;
            } else if (next) {
                text = `Next collection: ${formatCollectionDate(next)}`;
                cls = 'ok';
            }
        }

        // only touch the DOM when something changed (this also runs on a timer)
        const key = cls + '|' + text;
        if (row.dataset.daysHintKey === key) return;
        row.dataset.daysHintKey = key;

        let hint = row.querySelector('.days-supply-hint');
        if (!text) {
            if (hint) hint.remove();
        } else {
            if (!hint) {
                hint = document.createElement('div');
                daysInput.insertAdjacentElement('afterend', hint);
            }
            hint.className = 'days-supply-hint ' + cls;
            hint.innerHTML = text;
        }
        row.classList.toggle('days-expiry-warning', warning);
    }

    function refreshAllDaysSupplyHints() {
        if (typeof posTableBody === 'undefined' || !posTableBody) return;
        posTableBody.querySelectorAll('tr').forEach(updateDaysSupplyHint);
    }

    // What gets saved on each item and printed: the ISO date, or '' when not applicable.
    function nextCollectionISO(days) {
        const d = nextCollectionDate(days, startOfToday());
        return d ? isoDate(d) : '';
    }

    // Used when printing: the saved date if there is one, otherwise worked out from the invoice's own date.
    function nextCollectionForPrint(item, saleData) {
        if (item && item.next_collection) {
            const d = parseIsoDate(item.next_collection);
            if (d) return d;
        }
        const baseRaw = saleData && (saleData.created_at || saleData.date);
        const base = baseRaw ? new Date(baseRaw) : null;
        return nextCollectionDate(item && item.days_supplied, base);
    }

    function buildNextCollectionNoteHTML(saleData) {
        if (!saleData || saleData.client_sub_type !== 'NHIMA' || saleData.is_quotation) return '';
        const dates = (saleData.items || []).map(i => nextCollectionForPrint(i, saleData)).filter(Boolean);
        if (!dates.length) return '';
        const earliest = dates.reduce((a, b) => (a < b ? a : b));
        return `<div class="collection-note"><strong>NEXT COLLECTION (NHIMA)</strong>Earliest next collection: <u>${formatCollectionDate(earliest)}</u>. Collections are due ${NHIMA_COLLECTION_BUFFER_DAYS} days before each supply runs out (Days Supply &minus; ${NHIMA_COLLECTION_BUFFER_DAYS}). Please bring this invoice and your NHIMA card.</div>`;
    }

    // ============================================
    // NHIMA AMOUNT CHECK (Nov 2026, v4 - checked when you press SAVE)
    // SOP: capture the claim on the NHIMA site first, paste the claim number
    // here, press Save. At Save the ERP looks up NHIMA's Gross Amount for that
    // claim number (claim number only - the member is not compared) and
    // compares it with this invoice's Grand Total:
    //   * equal      -> the invoice saves.
    //   * different  -> a box opens: "Go back to invoice", "Check NHIMA again"
    //                   (after the NHIMA claim has been corrected) or
    //                   "Save anyway".
    // If NHIMA's amount is not in the ERP yet, the ERP asks the Griffins NHIMA
    // helper (on the computer sitting on NHIMA's Past Claims page) to open that
    // claim and read it - this takes a few seconds (nhima_claim_requests table).
    // The outcome is kept in sale.payment.nhima_gross_amount / nhima_amount_diff /
    // nhima_amount_source ('helper' | 'unchecked') / nhima_amount_override.
    // ============================================
    const NHIMA_AMOUNT_TOLERANCE = 0.01;
    const NHIMA_ASK_MAX_MS = 45 * 1000;      // how long Save waits for the helper to read the claim
    let nhimaLastCheck = null;               // { claim, total, extras } of the check done at the last Save

    function nhimaEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
    function nhimaK(n) { return 'K' + Number(n).toFixed(2); }
    function nhimaGrandTotal() { return parseFloat((document.getElementById('retailGrandTotal')?.textContent || '0').replace(/[^0-9.\-]/g, '')) || 0; }
    function nhimaClaimKey() { return (document.getElementById('retailClaimNumber')?.value || '').trim().toUpperCase(); }

    // Small read-only box under the Total that shows the result of the last check.
    function ensureNhimaAmountField() {
        const claimEl = document.getElementById('retailClaimNumber');
        if (!claimEl) return null;
        let box = document.getElementById('nhimaAmountBox');
        if (box) return box;
        box = document.createElement('div');
        box.id = 'nhimaAmountBox';
        box.style.cssText = 'margin-top:8px;';
        box.innerHTML =
            '<label for="retailNhimaGross" style="display:block;font-weight:600;font-size:0.85rem;margin-bottom:4px;">NHIMA Gross Amount (K) <span style="font-weight:400;color:#64748b;">&ndash; checked automatically when you press Save</span></label>' +
            '<input type="text" id="retailNhimaGross" readonly placeholder="checked when you press Save" autocomplete="off" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:0.95rem;box-sizing:border-box;background:#f1f5f9;">' +
            '<div id="nhimaAmountMsg" style="margin-top:6px;font-size:0.85rem;font-weight:600;line-height:1.4;display:none;border-radius:6px;padding:7px 10px;"></div>';
        const totalEl = document.getElementById('retailGrandTotal');
        const totalRow = totalEl && totalEl.parentElement;
        if (totalRow && totalRow.parentElement) {
            box.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px dashed #cbd5e1;';
            totalRow.insertAdjacentElement('afterend', box);
        } else {
            const host = claimEl.closest('.form-group') || claimEl.parentElement;
            host.insertAdjacentElement('afterend', box);
        }
        return box;
    }

    function nhimaShowResult(kind, text, gross) {
        const msg = document.getElementById('nhimaAmountMsg');
        const inp = document.getElementById('retailNhimaGross');
        if (!msg || !inp) return;
        if (!kind) { msg.style.display = 'none'; inp.value = ''; inp.style.borderColor = '#cbd5e1'; return; }
        const styles = { ok: ['#dcfce7', '#166534', '#16a34a'], warn: ['#fef3c7', '#92400e', '#f59e0b'], bad: ['#fee2e2', '#991b1b', '#dc2626'] }[kind];
        msg.style.background = styles[0]; msg.style.color = styles[1]; inp.style.borderColor = styles[2];
        msg.style.display = 'block'; msg.textContent = text;
        inp.value = (gross == null) ? '' : Number(gross).toFixed(2);
    }

    // A result belongs to one claim number and one total: forget it when either changes.
    function refreshNhimaAmountCheck() {
        const box = document.getElementById('nhimaAmountBox');
        const nhimaVisible = currentClientType === 'NHIMA';
        if (!box) { if (nhimaVisible) ensureNhimaAmountField(); return; }
        box.style.display = nhimaVisible ? '' : 'none';
        if (nhimaLastCheck && (nhimaClaimKey() !== nhimaLastCheck.claim || Math.abs(nhimaGrandTotal() - nhimaLastCheck.total) > 0.001)) {
            nhimaLastCheck = null;
            nhimaShowResult(null);
        }
    }

    function nhimaPaymentExtras() {
        if (nhimaLastCheck && nhimaLastCheck.claim === nhimaClaimKey() && Math.abs(nhimaLastCheck.total - nhimaGrandTotal()) <= 0.001) return nhimaLastCheck.extras;
        return {};
    }

    // ---- a simple modal: returns { setBody, close, result } ; result resolves with the clicked button's value ----
    function nhimaOpenModal({ title, tone, html, buttons }) {
        const c = { red: ['#991b1b', '#fee2e2'], amber: ['#92400e', '#fef3c7'], blue: ['#075985', '#e0f2fe'], green: ['#166534', '#dcfce7'] }[tone || 'blue'];
        const ov = document.createElement('div');
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
        ov.innerHTML =
            '<div role="dialog" aria-modal="true" style="background:#fff;border-radius:12px;max-width:580px;width:100%;max-height:90vh;overflow:auto;box-shadow:0 20px 50px rgba(0,0,0,.35);">' +
            '<div data-t style="padding:14px 18px;font-weight:700;font-size:1.05rem;border-radius:12px 12px 0 0;background:' + c[1] + ';color:' + c[0] + ';"></div>' +
            '<div data-b style="padding:16px 18px;font-size:.95rem;line-height:1.5;color:#1e293b;"></div>' +
            '<div data-f style="padding:0 18px 16px;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;"></div></div>';
        ov.querySelector('[data-t]').textContent = title;
        ov.querySelector('[data-b]').innerHTML = html;
        let done = null;
        const result = new Promise(r => { done = r; });
        let closed = false;
        const close = () => { if (closed) return; closed = true; document.removeEventListener('keydown', onKey, true); ov.remove(); };
        const finish = (v) => { close(); done(v); };
        const bar = ov.querySelector('[data-f]');
        const kinds = { primary: 'background:#1d4ed8;color:#fff;border:1px solid #1d4ed8;', warn: 'background:#fff;color:#92400e;border:1px solid #f59e0b;', plain: 'background:#fff;color:#475569;border:1px solid #cbd5e1;' };
        let first = null;
        (buttons || []).forEach(b => {
            const el = document.createElement('button');
            el.type = 'button'; el.textContent = b.label;
            el.style.cssText = 'padding:9px 14px;border-radius:8px;font-weight:600;font-size:.9rem;cursor:pointer;' + (kinds[b.kind] || kinds.plain);
            el.addEventListener('click', () => finish(b.value));
            bar.appendChild(el);
            if (!first || b.kind === 'primary') first = first && first.dataset.p ? first : el;
            if (b.kind === 'primary') el.dataset.p = '1';
        });
        const escBtn = (buttons || []).find(b => b.value === 'back' || b.value === 'cancel');
        function onKey(e) { if (e.key === 'Escape' && escBtn) { e.stopPropagation(); e.preventDefault(); finish(escBtn.value); } }
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(ov);
        if (first) try { first.focus(); } catch (e) { /* ignore */ }
        return { el: ov, close, result, setBody: (h) => { ov.querySelector('[data-b]').innerHTML = h; } };
    }
    function nhimaAsk(opts) { return nhimaOpenModal(opts).result; }

    function nhimaItemsHtml(row) {
        const items = (row && Array.isArray(row.items)) ? row.items.filter(i => i && (i.name || i.code)) : [];
        if (!items.length) return '';
        const trs = items.slice(0, 15).map(i =>
            '<tr><td style="padding:3px 6px;border-top:1px solid #e2e8f0;">' + nhimaEsc(i.name || i.code) + '</td><td style="padding:3px 6px;border-top:1px solid #e2e8f0;text-align:right;white-space:nowrap;">' + (i.gross == null ? '' : nhimaK(i.gross)) + '</td></tr>').join('');
        return '<div style="margin-top:10px;font-size:.8rem;color:#475569;"><div style="font-weight:700;margin-bottom:3px;">Lines on NHIMA for this claim</div>' +
            '<table style="width:100%;border-collapse:collapse;">' + trs + '</table>' + (items.length > 15 ? '<div>+ ' + (items.length - 15) + ' more</div>' : '') + '</div>';
    }

    async function nhimaLookupRow(claim) {
        const { data, error } = await supabaseClient.from('nhima_claim_results').select('*').eq('claim_number', claim).maybeSingle();
        return { data: error ? null : data, error };
    }

    // Finds NHIMA's record of this claim: already in the ERP, or asked for through the helper.
    // Returns { row } | { notFound } | { timeout } | { cancelled } | { error }
    async function nhimaGetClaim(claim, force, oldStamp) {
        if (!force) {
            const first = await nhimaLookupRow(claim);
            if (first.data) return { row: first.data };
        }
        const nowIso = new Date().toISOString();
        const { error: reqErr } = await supabaseClient.from('nhima_claim_requests')
            .upsert({ claim_number: claim, status: 'pending', force_refresh: !!force, requested_at: nowIso, updated_at: nowIso }, { onConflict: 'claim_number' });
        if (reqErr) return { error: reqErr.message || String(reqErr) };
        let cancelled = false;
        const modal = nhimaOpenModal({
            title: 'Checking claim ' + claim + ' on NHIMA...', tone: 'blue',
            html: '<div>Asking NHIMA for this claim\'s amount. This takes a few seconds (<b data-sec>0</b>s).</div>' +
                  '<div style="margin-top:6px;color:#64748b;font-size:.85rem;">The computer that stays on NHIMA\'s Past Claims page reads it for us. Please wait.</div>',
            buttons: [{ label: 'Cancel', value: 'cancel' }]
        });
        modal.result.then(v => { if (v === 'cancel') cancelled = true; });
        const t0 = Date.now();
        try {
            while (!cancelled && Date.now() - t0 < NHIMA_ASK_MAX_MS) {
                await new Promise(r => setTimeout(r, 1500));
                if (cancelled) break;
                const s = modal.el.querySelector('[data-sec]'); if (s) s.textContent = Math.round((Date.now() - t0) / 1000);
                const got = await nhimaLookupRow(claim);
                if (got.data && (!force || got.data.updated_at !== oldStamp)) return { row: got.data };
                const rq = await supabaseClient.from('nhima_claim_requests').select('status').eq('claim_number', claim).maybeSingle();
                if (rq.data && rq.data.status === 'not_found') return { notFound: true };
            }
        } finally { modal.close(); }
        return cancelled ? { cancelled: true } : { timeout: true };
    }

    // The check done at Save. Returns { proceed: true|false }.
    async function nhimaSaveCheck(claimRaw, total) {
        const claim = String(claimRaw || '').trim().toUpperCase();
        let force = false, oldStamp = null;
        for (;;) {
            const res = await nhimaGetClaim(claim, force, oldStamp);
            if (res.cancelled) return { proceed: false };

            if (res.row) {
                const row = res.row;
                const gross = Number(row.gross_amount);
                const diff = Math.round((total - gross) * 100) / 100;
                if (Math.abs(diff) <= NHIMA_AMOUNT_TOLERANCE) {
                    nhimaLastCheck = { claim, total, extras: { nhima_gross_amount: gross, nhima_amount_diff: diff, nhima_amount_source: 'helper' } };
                    nhimaShowResult('ok', '✓ Matches NHIMA: ' + nhimaK(gross) + ' = invoice ' + nhimaK(total) + '.', gross);
                    return { proceed: true };
                }
                const choice = await nhimaAsk({
                    title: '⚠ AMOUNT DOES NOT MATCH NHIMA', tone: 'red',
                    html: '<div>NHIMA claim <b>' + nhimaEsc(claim) + '</b>: <b>' + nhimaK(gross) + '</b></div>' +
                          '<div>This invoice: <b>' + nhimaK(total) + '</b> &mdash; ' + (diff > 0 ? 'HIGHER' : 'LOWER') + ' than NHIMA by <b>' + nhimaK(Math.abs(diff)) + '</b></div>' +
                          '<div style="margin-top:10px;">Fix one of them: change the invoice items/prices to match NHIMA, or &mdash; if the NHIMA claim is the one that is wrong &mdash; correct it on NHIMA and press <b>Check NHIMA again</b>.</div>' +
                          nhimaItemsHtml(row),
                    buttons: [
                        { label: 'Save anyway', value: 'anyway', kind: 'warn' },
                        { label: 'Check NHIMA again', value: 'again', kind: 'plain' },
                        { label: 'Go back to invoice', value: 'back', kind: 'primary' }
                    ]
                });
                if (choice === 'again') { force = true; oldStamp = row.updated_at; continue; }
                if (choice === 'anyway') {
                    nhimaLastCheck = { claim, total, extras: { nhima_gross_amount: gross, nhima_amount_diff: diff, nhima_amount_source: 'helper', nhima_amount_override: true } };
                    nhimaShowResult('bad', '⚠ Saved with a difference: NHIMA ' + nhimaK(gross) + ' vs invoice ' + nhimaK(total) + '.', gross);
                    return { proceed: true };
                }
                return { proceed: false };
            }

            let title, text;
            if (res.notFound) {
                title = 'NHIMA does not show this claim'; text = 'Claim <b>' + nhimaEsc(claim) + '</b> is not on NHIMA\'s Past Claims list. Check the claim number for a typo, or make sure the claim has been captured on NHIMA first.';
            } else if (res.timeout) {
                title = 'Could not read this claim from NHIMA'; text = 'No answer came back in ' + (NHIMA_ASK_MAX_MS / 1000) + ' seconds. The computer that stays on NHIMA\'s <b>Past Claims</b> page (with the Griffins helper) may be off, signed out of NHIMA, or not on that page.';
            } else {
                title = 'Could not ask NHIMA'; text = 'The request could not be sent (' + nhimaEsc(res.error || 'unknown error') + '). Check the internet connection.';
            }
            const choice = await nhimaAsk({
                title, tone: 'amber',
                html: '<div>' + text + '</div><div style="margin-top:8px;">This invoice has <b>not</b> been checked against NHIMA (' + nhimaK(total) + ').</div>',
                buttons: [
                    { label: 'Save without checking', value: 'skip', kind: 'warn' },
                    { label: 'Try again', value: 'again', kind: 'plain' },
                    { label: 'Go back to invoice', value: 'back', kind: 'primary' }
                ]
            });
            if (choice === 'again') { force = false; oldStamp = null; continue; }
            if (choice === 'skip') {
                nhimaLastCheck = { claim, total, extras: { nhima_amount_source: 'unchecked' } };
                nhimaShowResult('warn', 'Saved WITHOUT an NHIMA check (invoice ' + nhimaK(total) + ').', null);
                return { proceed: true };
            }
            return { proceed: false };
        }
    }

    document.addEventListener('input', function (e) {
        if (e.target && e.target.id === 'retailClaimNumber') refreshNhimaAmountCheck();
    });
    setInterval(refreshNhimaAmountCheck, 700); // follows Grand Total / client-type changes (no network)

    function updateRowRate(row) {
        if (!row) return;
        const batchSelect = row.querySelector('.retail-pos-batch');
        const rateInput = row.querySelector('.retail-pos-rate');
        const packInput = row.querySelector('.retail-pos-pack-size');
        const expiryInput = row.querySelector('.retail-pos-expiry');

        if (!batchSelect || !rateInput || !packInput) return;

        const selected = batchSelect.options[batchSelect.selectedIndex];
        if (expiryInput) expiryInput.value = (selected && selected.value) ? (selected.dataset.expiry || '') : '';
        if (!selected || !selected.value) {
            rateInput.value = '';
            return;
        }

        const costPrice = parseFloat(selected.dataset.cost) || 0;
        const nhimaPrice = parseFloat(selected.dataset.nhima) || 0;
        const packSize = parseFloat(selected.dataset.pack) || 1;

        // 🔥 CHANGED: dynamic pricing engine. Regular/Online markup % is no
        // longer typed in per-product -- it's computed live from the PACK
        // cost (unit cost * pack size) via the exponential curve set in
        // Admin (company_settings), so higher-cost products automatically
        // get a slimmer margin and lower-cost products a fatter one. Staff
        // is a flat global rate. NHIMA is untouched -- fixed manual price.
        const costPerPack = costPrice * packSize;
        let percent = 0;
        if (currentClientType === 'REGULAR') {
            percent = computeExponentialMarkupPercent(
                costPerPack,
                companySettings.retail_regular_markup_max_percent,
                companySettings.retail_regular_markup_min_percent,
                companySettings.markup_cost_min,
                companySettings.markup_cost_max
            );
        } else if (currentClientType === 'ONLINE') {
            percent = computeExponentialMarkupPercent(
                costPerPack,
                companySettings.retail_online_markup_max_percent,
                companySettings.retail_online_markup_min_percent,
                companySettings.markup_cost_min,
                companySettings.markup_cost_max
            );
        } else if (currentClientType === 'STAFF') {
            percent = companySettings.retail_staff_markup_percent;
        }

        if (currentClientType === 'NHIMA') {
            packInput.value = 'EACH';
            rateInput.value = nhimaPrice.toFixed(2);
        } else {
            packInput.value = packSize + 's';
            let saleRate = costPrice * packSize * (1 + (percent / 100));
            // REGULAR: round the pack price to a clean figure (see roundRegularPackPrice)
            if (currentClientType === 'REGULAR') saleRate = roundRegularPackPrice(saleRate, costPrice * packSize);
            rateInput.value = saleRate.toFixed(2);
        }
    }

    function updateRowTotal(row) {
        if (!row) return;
        const rate = parseFloat(row.querySelector('.retail-pos-rate')?.value) || 0;
        const qty = parseInt(row.querySelector('.retail-pos-qty')?.value) || 0;
        const totalInput = row.querySelector('.retail-pos-total');
        if (totalInput) totalInput.value = (rate * qty).toFixed(2);
    }

    // 🔥 ADDED: small "N" badge next to the "Items" section header in the
    // redesigned layout -- just counts rows that actually have a product
    // picked (the trailing always-blank template row doesn't count).
    function updateItemCountBadge() {
        const badge = document.getElementById('retailItemCountBadge');
        if (!badge) return;
        const rows = posTableBody.querySelectorAll('tr');
        let count = 0;
        rows.forEach(row => {
            const itemSelect = row.querySelector('.retail-pos-item');
            if (itemSelect && itemSelect.value) count++;
        });
        badge.textContent = String(count);
    }

    function updateTotals() {
        const rows = posTableBody.querySelectorAll('tr');
        let subtotal = 0;
        let totalTax = 0;

        rows.forEach(row => {
            const total = parseFloat(row.querySelector('.retail-pos-total')?.value) || 0;
            const taxRate = parseFloat(row.querySelector('.retail-pos-tax')?.value) || 0;

            if (taxRate > 0 && total > 0) {
                const taxAmount = total * (taxRate / (100 + taxRate));
                subtotal += total - taxAmount;
                totalTax += taxAmount;
            } else {
                subtotal += total;
            }
        });

        updateItemCountBadge();

        const grandTotal = subtotal + totalTax;

        document.getElementById('retailSubtotal').textContent = `K${subtotal.toFixed(2)}`;
        document.getElementById('retailTotalTax').textContent = `K${totalTax.toFixed(2)}`;
        document.getElementById('retailGrandTotal').textContent = `K${grandTotal.toFixed(2)}`;
    }

    function updateRowRates() {
        const rows = posTableBody.querySelectorAll('tr');
        rows.forEach(row => updateRowRate(row));
    }

    // ============================================
    // CLIENT HISTORY
    // ============================================
    async function loadClientHistory() {
        const container = document.getElementById('clientHistoryContent');
        if (!container) return;

        let clientIdentifier = null;
        let clientType = currentClientType;

        if (clientType === 'NHIMA') {
            const nhimaNumber = document.getElementById('retailNhimaNumber')?.value;
            if (!nhimaNumber) {
                container.innerHTML = `
                    <div style="text-align: center; padding: 20px 10px; color: #64748b; font-size: 0.9rem;">
                        <i class="fa-solid fa-user" style="font-size: 1.5rem; display: block; margin-bottom: 8px; opacity: 0.3;"></i>
                        <p>Select an NHIMA member</p>
                    </div>
                `;
                if (historyBadge) historyBadge.style.display = 'none';
                return;
            }
            clientIdentifier = nhimaNumber;
        } else {
            const phone = document.getElementById('retailRegPhone')?.value;
            if (!phone) {
                container.innerHTML = `
                    <div style="text-align: center; padding: 20px 10px; color: #64748b; font-size: 0.9rem;">
                        <i class="fa-solid fa-phone" style="font-size: 1.5rem; display: block; margin-bottom: 8px; opacity: 0.3;"></i>
                        <p>Select a phone number</p>
                    </div>
                `;
                if (historyBadge) historyBadge.style.display = 'none';
                return;
            }
            clientIdentifier = phone;
        }

        try {
            let query = supabaseClient
                .from('sales')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(20);

            if (clientType === 'NHIMA') {
                query = query.filter('customer_data->>nhima_number', 'eq', clientIdentifier);
            } else {
                query = query.filter('customer_data->>phone', 'eq', clientIdentifier);
            }

            const { data: sales, error } = await query;

            if (error) throw error;

            if (!sales || sales.length === 0) {
                container.innerHTML = `
                    <div style="text-align: center; padding: 20px 10px; color: #64748b; font-size: 0.9rem;">
                        <i class="fa-solid fa-receipt" style="font-size: 1.5rem; display: block; margin-bottom: 8px; opacity: 0.3;"></i>
                        <p>No previous transactions</p>
                    </div>
                `;
                if (historyBadge) historyBadge.style.display = 'none';
                return;
            }

            if (historyBadge) historyBadge.style.display = 'inline';

            if (!historyVisible && clientHistoryContainer) {
                clientHistoryContainer.style.display = 'block';
                historyVisible = true;
                if (historyToggleIcon) {
                    historyToggleIcon.className = 'fa-solid fa-chevron-up';
                }
            }

            let html = '';

            sales.forEach((sale, saleIndex) => {
                const statusColor = (sale.status === 'COMPLETED' || sale.status === 'Paid') ? '#10b981' : '#f59e0b';
                const date = new Date(sale.created_at).toLocaleDateString();
                const time = new Date(sale.created_at).toLocaleTimeString();
                const items = sale.items || [];

                html += `
                    <div style="margin-top: ${saleIndex > 0 ? '12px' : '0'}; padding: 10px; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0;">
                        <!-- 🔥 CHANGED: stacked into narrower rows (was one wide flex row) so this
                             reads cleanly in the ~300px customer/history sidebar instead of the old
                             full-width bottom panel -- same data, same .add-all-items delegation. -->
                        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 4px;">
                            <span style="font-weight: 600; font-size: 0.83rem;">${sale.sale_id}</span>
                            <span style="font-weight: 600; color: #0f172a; font-size: 0.83rem;">K${(sale.grand_total || 0).toFixed(2)}</span>
                        </div>
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <span style="font-size: 0.68rem; color: #64748b;">${date} ${time}</span>
                            <span style="background: ${statusColor}; color: white; padding: 1px 10px; border-radius: 10px; font-size: 0.63rem;">${sale.status}</span>
                        </div>
                        <button class="add-all-items" data-sale-id="${sale.id}" style="width: 100%; background: #10b981; color: white; border: none; padding: 5px 10px; border-radius: 4px; cursor: pointer; font-size: 0.68rem; margin-bottom: 8px;">
                            <i class="fa-solid fa-cart-plus"></i> Add All Items
                        </button>
                        <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                `;

                items.forEach((item) => {
                    const qty = item.qty || 0;
                    const packSize = item.pack_size || 'EACH';
                    html += `
                        <div class="history-item" data-product-id="${item.product_id || ''}" data-batch-id="${item.batch_id || ''}" data-qty="${qty}" style="display: inline-flex; align-items: center; gap: 6px; background: white; padding: 4px 10px; border-radius: 4px; border: 1px solid #e2e8f0; cursor: pointer; transition: all 0.2s; font-size: 0.8rem;" onmouseover="this.style.borderColor='#2563eb'" onmouseout="this.style.borderColor='#e2e8f0'">
                            <span style="font-weight: 500;">${item.product_name || 'Unknown'}</span>
                            <span style="color: #64748b;">(${packSize} × ${qty})</span>
                            <button class="quick-fill-btn" style="background: #2563eb; color: white; border: none; padding: 1px 8px; border-radius: 3px; cursor: pointer; font-size: 0.65rem;">
                                <i class="fa-solid fa-plus"></i>
                            </button>
                        </div>
                    `;
                });

                html += `
                        </div>
                    </div>
                `;
            });

            container.innerHTML = html;

            container.querySelectorAll('.quick-fill-btn').forEach(btn => {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    const parent = this.closest('.history-item');
                    if (parent) {
                        const productId = parent.dataset.productId;
                        const batchId = parent.dataset.batchId;
                        const qty = parseInt(parent.dataset.qty) || 1;
                        quickFillItem(productId, batchId, qty, true);
                    }
                });
            });

            container.querySelectorAll('.history-item').forEach(item => {
                item.addEventListener('click', function (e) {
                    if (e.target.closest('.quick-fill-btn')) return;
                    const productId = this.dataset.productId;
                    const batchId = this.dataset.batchId;
                    const qty = parseInt(this.dataset.qty) || 1;
                    quickFillItem(productId, batchId, qty, true);
                });
            });

            container.querySelectorAll('.add-all-items').forEach(btn => {
                btn.addEventListener('click', async function (e) {
                    e.stopPropagation();
                    const saleId = this.dataset.saleId;
                    await addAllItemsFromSale(saleId);
                });
            });

        } catch (error) {
            console.error('Error loading client history:', error);
            container.innerHTML = `
                <div style="text-align: center; padding: 20px; color: #dc2626; font-size: 0.85rem;">
                    <i class="fa-solid fa-circle-exclamation"></i>
                    <p>Error loading history</p>
                </div>
            `;
        }
    }

    // ============================================
    // VIEW SALE DETAIL
    // ============================================
    async function viewSaleDetail(saleId) {
        try {
            const { data: sale, error } = await supabaseClient
                .from('sales')
                .select('*')
                .eq('id', saleId)
                .maybeSingle();

            if (error) throw error;

            const saleData = {
                sale_id: sale.sale_id,
                type: sale.type,
                prefix: sale.prefix,
                client_type: sale.client_type,
                client_sub_type: sale.client_sub_type,
                is_quotation: !!sale.is_quotation,
                created_at: sale.created_at,
                customer: sale.customer_data || {},
                items: sale.items || [],
                payment: sale.payment || { type: 'Credit', note: '' },
                totals: {
                    subtotal: sale.subtotal || 0,
                    tax: sale.tax || 0,
                    grand_total: sale.grand_total || 0
                },
                date: new Date(sale.created_at).toLocaleString(),
                status: sale.status
            };

            showViewItemsModal(saleData);

        } catch (error) {
            console.error('Error viewing sale detail:', error);
            alert('Error loading sale details: ' + error.message);
        }
    }

    // ============================================
    // 🔥 ADDED: SEARCH INVOICES & QUOTATIONS
    // ============================================
    async function searchSalesRecords(query) {
        const resultsEl = document.getElementById('retailSearchResults');
        if (!resultsEl) return;

        resultsEl.innerHTML = `<div style="text-align:center; padding:30px; color:#94a3b8;"><i class="fa-solid fa-spinner fa-spin"></i> Searching...</div>`;

        try {
            let dbQuery = supabaseClient
                .from('sales')
                .select('id, sale_id, created_at, grand_total, status, is_quotation, customer_data, client_type, client_sub_type, claim_number, bypass_number, credit_status, credited_amount')
                // 🔥 FIX: this used to search across ALL sale types --
                // Retail, Wholesale, Donation. Wholesale stores rate as a
                // pack-adjusted price, completely different from how
                // Retail's POS interprets it as per-unit -- loading a
                // Wholesale sale into the Retail form produced exactly
                // the "amount is per unit, not the real total" confusion.
                // This is Retail's own search, so it should only ever
                // return Retail sales.
                .eq('client_type', 'RETAIL');

            // 🔥 ADDED: "Only NHIMA sales still needing a Claim Number" --
            // this is the worklist for the fingerprint-bypass workflow:
            // sales that were saved with a Bypass Number instead of a real
            // Claim Number, still waiting for someone to come back and
            // fill the real one in once NHIMA approves it. Skips
            // quotations (never had a claim number to begin with) and
            // widens the limit since this can legitimately turn up more
            // than 20 at a time.
            const onlyPendingClaim = document.getElementById('retailPendingClaimOnlyCheckbox')?.checked;
            if (onlyPendingClaim) {
                dbQuery = dbQuery
                    .eq('client_sub_type', 'NHIMA')
                    .is('claim_number', null)
                    .not('bypass_number', 'is', null)
                    .neq('is_quotation', true);
            }

            dbQuery = dbQuery
                .order('created_at', { ascending: false })
                .limit(onlyPendingClaim ? 100 : 20);

            // Blank search shows the most recent 20; otherwise match the
            // invoice/quotation number, customer name, NHIMA claim
            // number, or bypass number (partial, case-insensitive). 🔥
            // ADDED: this used to only ever match the invoice number --
            // there was no way to find an older invoice by the patient's
            // name or claim number alone, which is exactly what you'd
            // have on hand if you don't remember the invoice number
            // itself. No date limit here either -- this already searches
            // every RETAIL sale ever saved, not just today's.
            if (query && query.trim() !== '') {
                const term = query.trim().replace(/[%_]/g, '\\$&');
                dbQuery = dbQuery.or(
                    `sale_id.ilike.%${term}%,claim_number.ilike.%${term}%,bypass_number.ilike.%${term}%,customer_data->>full_name.ilike.%${term}%`
                );
            }

            const { data: results, error } = await dbQuery;
            if (error) throw error;

            renderSearchResults(results || []);

        } catch (error) {
            console.error('Error searching sales:', error);
            resultsEl.innerHTML = `<div style="text-align:center; padding:30px; color:#dc2626;">Error searching: ${error.message}</div>`;
        }
    }

    function renderSearchResults(results) {
        const resultsEl = document.getElementById('retailSearchResults');
        if (!resultsEl) return;

        if (results.length === 0) {
            resultsEl.innerHTML = `<div style="text-align:center; padding:30px; color:#94a3b8;">No matching invoices or quotations found.</div>`;
            return;
        }

        const isAdmin = currentUserRole === 'Admin';
        const canCredit = currentUserRole === 'Admin' || currentUserRole === 'Manager';

        resultsEl.innerHTML = results.map(r => {
            const isQuotation = r.is_quotation;
            const date = new Date(r.created_at).toLocaleDateString();
            const customerName = r.customer_data?.full_name || 'N/A';
            const typeLabel = isQuotation
                ? `<span style="background:#fef3c7; color:#92400e; padding:2px 10px; border-radius:10px; font-size:0.7rem; font-weight:600;">QUOTATION</span>`
                : `<span style="background:#dcfce7; color:#166534; padding:2px 10px; border-radius:10px; font-size:0.7rem; font-weight:600;">INVOICE</span>`;

            // Quotations: View + Convert to Invoice.
            // Real invoices: View + Edit, and Delete (Admin only).
            const actions = isQuotation ? `
                <button class="search-view-btn" data-id="${r.id}" style="background:#2563eb; color:white; border:none; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:0.75rem;"><i class="fa-solid fa-eye"></i> View</button>
                <button class="search-convert-btn" data-id="${r.id}" style="background:#059669; color:white; border:none; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:0.75rem;"><i class="fa-solid fa-arrow-right-arrow-left"></i> Convert to Invoice</button>
            ` : `
                <button class="search-view-btn" data-id="${r.id}" style="background:#2563eb; color:white; border:none; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:0.75rem;"><i class="fa-solid fa-eye"></i> View</button>
                ${r.credit_status ? '' : `<button class="search-edit-btn" data-id="${r.id}" style="background:#f59e0b; color:white; border:none; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:0.75rem;"><i class="fa-solid fa-pen"></i> Edit</button>`}
                ${canCredit && r.credit_status !== 'FULL' ? `<button class="search-credit-btn" data-id="${r.id}" style="background:#dc2626; color:white; border:none; padding:5px 12px; border-radius:4px; cursor:pointer; font-size:0.75rem;"><i class="fa-solid fa-rotate-left"></i> Credit Note</button>` : ''}
            `;

            // 🔥 ADDED: a bypass-only sale (no Claim Number yet, but a
            // Bypass Number on file) gets a visible amber flag here so
            // it's obvious which invoices are still waiting on NHIMA to
            // release the real claim number -- these are exactly what
            // the "Only NHIMA sales still needing a Claim Number"
            // checkbox above the search box filters down to.
            const claimStatusHtml = r.claim_number
                ? ` &middot; Claim# ${r.claim_number}`
                : (r.bypass_number
                    ? ` &middot; <span style="background:#fef3c7; color:#92400e; padding:1px 8px; border-radius:8px; font-weight:600;">Bypass# ${r.bypass_number} -- Claim Pending</span>`
                    : '');

            return `
                <div style="padding:12px; margin-bottom:8px; background:#f8fafc; border-radius:6px; border:1px solid #e2e8f0;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <div>
                            <span style="font-weight:600;">${r.sale_id}</span> ${typeLabel} ${r.credit_status ? `<span style="background:#fee2e2; color:#991b1b; padding:2px 10px; border-radius:10px; font-size:0.7rem; font-weight:600;">${r.credit_status === 'FULL' ? 'CREDITED' : 'PART-CREDITED'} K${(r.credited_amount || 0).toFixed(2)}</span>` : ''}
                            <div style="font-size:0.8rem; color:#64748b; margin-top:2px;">${customerName}${claimStatusHtml} &middot; ${date} &middot; K${(r.grand_total || 0).toFixed(2)}</div>
                        </div>
                        <div style="display:flex; gap:6px;">${actions}</div>
                    </div>
                </div>
            `;
        }).join('');

        // Wire up the buttons just rendered.
        resultsEl.querySelectorAll('.search-view-btn').forEach(btn => {
            btn.addEventListener('click', () => viewSaleDetail(btn.dataset.id));
        });

        resultsEl.querySelectorAll('.search-edit-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                // 🔥 ADDED: loading this invoice for edit does a handful of
                // Supabase round trips (the sale row, then every product +
                // batch it needs) before the form is ready, which can take
                // a moment -- with nothing on screen changing in the
                // meantime it looked frozen. Same disable+spinner pattern
                // used on the Save buttons elsewhere: swap the button
                // itself into a "Loading..." state for that stretch,
                // instead of a popup the user has to dismiss once it's
                // done (see the showToast() change in loadSaleForEdit()).
                if (btn.disabled) return;
                btn.disabled = true;
                const originalHtml = btn.innerHTML;
                btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Loading...';
                try {
                    const loadedOk = await loadSaleByIdForEdit(btn.dataset.id);
                    if (loadedOk) document.getElementById('retailSearchModal').style.display = 'none';
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = originalHtml;
                }
            });
        });

        resultsEl.querySelectorAll('.search-convert-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                await convertQuotationToInvoice(btn.dataset.id);
                document.getElementById('retailSearchModal').style.display = 'none';
            });
        });

        resultsEl.querySelectorAll('.search-credit-btn').forEach(btn => {
            btn.addEventListener('click', () => openCreditNoteModal(btn.dataset.id, {
                onDone: () => searchSalesRecords(document.getElementById('retailSearchInput')?.value || '')
            }));
        });
    }

    // Shared by both Edit and Convert -- fetches a sale row and maps it
    // into the shape loadSaleForEdit() expects.
    async function fetchSaleDataById(id) {
        const { data: sale, error } = await supabaseClient
            .from('sales')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (error) throw error;
        if (!sale) return null;

        return {
            db_id: sale.id,
            sale_id: sale.sale_id,
            client_sub_type: sale.client_sub_type,
            customer_data: sale.customer_data || {},
            items: sale.items || [],
            payment: sale.payment || { type: 'Cash', note: '' },
        };
    }

    async function loadSaleByIdForEdit(id) {
        try {
            const { data: creditCheck } = await supabaseClient.from('sales').select('credit_status').eq('id', id).maybeSingle();
            if (creditCheck && creditCheck.credit_status) {
                alert('This invoice already has a credit note, so it can no longer be edited. Issue another credit note, or make a new invoice.');
                return false;
            }
            const saleData = await fetchSaleDataById(id);
            if (!saleData) {
                alert('Could not find that sale.');
                return false;
            }
            return await loadSaleForEdit(saleData);
        } catch (error) {
            console.error('Error loading sale for edit:', error);
            alert('Error loading sale: ' + error.message);
            return false;
        }
    }

    // 🔥 ADDED: loads a quotation's items/customer into the POS form for
    // review, exactly like editing -- but gives it a FRESH invoice number
    // rather than reusing the quotation's QGR- number, since converting
    // means it becomes a genuinely new, separate invoice. The person still
    // has to review and click Save themselves to actually finalize it --
    // this only prepares the form, it never auto-saves.
    async function convertQuotationToInvoice(id) {
        try {
            const saleData = await fetchSaleDataById(id);
            if (!saleData) {
                alert('Could not find that quotation.');
                return;
            }

            await loadSaleForEdit(saleData);

            // Overwrite the loaded QGR- number with a fresh GRI- invoice
            // number -- loadSaleForEdit() sets the original quotation
            // number, which is correct for actual editing but wrong here.
            generateNextSaleId();

            alert('✅ Quotation loaded. Review the details, then click Save to finalize it as a real invoice.');
        } catch (error) {
            console.error('Error converting quotation:', error);
            alert('Error converting quotation: ' + error.message);
        }
    }

    // 🔥 FIXED: Delete now undoes everything the invoice did, the same way
    // editing an invoice does (see the edit-save block in saveTransaction):
    //   1. puts the stock back (bundle/kit lines go back to their component
    //      products, per the bundle recipe -- same as the edit path)
    //   2. removes the accounting entries it posted (matched by reference:
    //      the invoice number, and "<invoice number>-COGS")
    //   3. removes the invoice lines and the invoice itself
    // A Quotation never moved stock or posted accounting, so only step 3
    // applies to it. An invoice that already has a customer receipt applied
    // to it is NOT deleted -- reverse the receipt first. Admin-only, checked
    // twice: the button is hidden from non-Admins in renderSearchResults(),
    // and the role is re-verified here.
    async function deleteSaleRecord(id, saleNumber) {
        // Invoices are never deleted any more -- a deleted sale leaves nothing to audit.
        // Use a Credit Note (Search Invoices > Credit Note) instead.
        alert('Invoices can no longer be deleted. Please issue a Credit Note instead (Search Invoices > Credit Note).');
        return;
        if (currentUserRole !== 'Admin') {
            alert('Only an Admin can delete a sale record.');
            return;
        }

        const confirmed = confirm(
            `Delete ${saleNumber}?\n\nThis will:\n` +
            `  - put the stock back\n` +
            `  - remove the accounting entries this invoice posted\n` +
            `  - permanently remove the invoice\n\nThis cannot be undone.`
        );
        if (!confirmed) return;

        const stockRestored = new Map(); // batch id -> units added back (taken off again if the lines then fail to delete)
        try {
            const { data: sale, error: saleLookupError } = await supabaseClient
                .from('sales')
                .select('id, sale_id, is_quotation')
                .eq('id', id)
                .maybeSingle();
            if (saleLookupError) throw saleLookupError;
            if (!sale) {
                alert('This invoice no longer exists.');
                searchSalesRecords(document.getElementById('retailSearchInput')?.value || '');
                return;
            }
            const invoiceNumber = sale.sale_id || saleNumber;
            const isQuotationRecord = !!sale.is_quotation;

            if (!isQuotationRecord) {
                const { data: receiptLinks, error: receiptError } = await supabaseClient
                    .from('customer_receipt_invoices')
                    .select('id')
                    .eq('sale_id', id)
                    .limit(1);
                if (receiptError) throw receiptError;
                if (receiptLinks && receiptLinks.length > 0) {
                    alert(`❌ ${invoiceNumber} cannot be deleted because a customer receipt has been applied to it.\n\nReverse that receipt first, then delete the invoice. Nothing was changed.`);
                    return;
                }
            }

            const { data: items, error: itemsError } = await supabaseClient
                .from('sale_items')
                .select('product_id, batch_id, quantity, pack_size')
                .eq('sale_id', id);
            if (itemsError) throw itemsError;

            // ---- 1. stock back (invoices only) ----
            if (!isQuotationRecord && items && items.length > 0) {
                const { data: productFlags, error: flagError } = await supabaseClient
                    .from('products')
                    .select('id, is_bundle')
                    .in('id', [...new Set(items.map(i => i.product_id))]);
                if (flagError) throw flagError;
                const bundleProductIds = new Set((productFlags || []).filter(p => p.is_bundle).map(p => p.id));

                const qtyToRestoreByBatch = new Map();
                const bundleItems = [];
                for (const item of items) {
                    if (bundleProductIds.has(item.product_id)) { bundleItems.push(item); continue; }
                    if (!item.batch_id) continue;
                    const packQty = item.pack_size === 'EACH' ? 1 : (parseInt(item.pack_size) || 1);
                    qtyToRestoreByBatch.set(item.batch_id, (qtyToRestoreByBatch.get(item.batch_id) || 0) + (item.quantity || 0) * packQty);
                }

                if (bundleItems.length > 0) {
                    const { data: recipeRows, error: recipeError } = await supabaseClient
                        .from('bundle_components')
                        .select('bundle_product_id, component_product_id, qty_per_bundle')
                        .in('bundle_product_id', [...new Set(bundleItems.map(i => i.product_id))]);
                    if (recipeError) throw recipeError;

                    const restoreByComponent = new Map();
                    for (const item of bundleItems) {
                        for (const r of (recipeRows || []).filter(r => r.bundle_product_id === item.product_id)) {
                            restoreByComponent.set(r.component_product_id, (restoreByComponent.get(r.component_product_id) || 0) + (item.quantity || 0) * r.qty_per_bundle);
                        }
                    }
                    if (restoreByComponent.size > 0) {
                        // same rule as the edit path: credit the component's earliest-expiry real batch
                        const { data: compBatches, error: compError } = await supabaseClient
                            .from('batches')
                            .select('id, product_id, total_qty')
                            .in('product_id', [...restoreByComponent.keys()])
                            .order('expiry_date', { ascending: true });
                        if (compError) throw compError;
                        for (const [componentId, qty] of restoreByComponent.entries()) {
                            const target = (compBatches || []).find(b => b.product_id === componentId);
                            if (target) {
                                qtyToRestoreByBatch.set(target.id, (qtyToRestoreByBatch.get(target.id) || 0) + qty);
                            } else {
                                console.warn(`Could not restore ${qty} units to component ${componentId} -- no batch found.`);
                            }
                        }
                    }
                }

                // Atomic + checked (Oct 2026): all batches are put back in ONE database
                // step, and if any part fails whatever did go through is taken off again
                // and the delete stops -- so stock can never be half restored.
                const restoreDeltas = [...qtyToRestoreByBatch.entries()].map(([batch_id, delta]) => ({ batch_id, delta }));
                if (restoreDeltas.length > 0) {
                    const adj = await adjustBatchStock(restoreDeltas);
                    if (!adj.ok) {
                        const done = restoreDeltas.filter(d => !adj.failedIds.includes(d.batch_id));
                        await adjustBatchStock(done.map(d => ({ batch_id: d.batch_id, delta: -d.delta })));
                        throw new Error('Could not put the stock back, so nothing was deleted. Please try again.');
                    }
                    for (const d of restoreDeltas) stockRestored.set(d.batch_id, d.delta);
                }
            }

            // ---- 2. lines, then accounting entries (invoices only) ----
            const { error: itemsDeleteError } = await supabaseClient
                .from('sale_items')
                .delete()
                .eq('sale_id', id);
            if (itemsDeleteError) {
                // the lines are still there, so a retry would put the stock back a second
                // time -- take back what was just added before reporting the error
                await adjustBatchStock([...stockRestored.entries()].map(([batch_id, units]) => ({ batch_id, delta: -units })));
                throw itemsDeleteError;
            }

            if (!isQuotationRecord) {
                const { data: journals, error: journalLookupError } = await supabaseClient
                    .from('journal_entries')
                    .select('id')
                    .in('reference', [invoiceNumber, `${invoiceNumber}-COGS`]);
                if (journalLookupError) throw journalLookupError;
                if (journals && journals.length > 0) {
                    const journalIds = journals.map(j => j.id);
                    const { error: linesError } = await supabaseClient
                        .from('journal_lines').delete().in('journal_entry_id', journalIds);
                    if (linesError) throw linesError;
                    const { error: entriesError } = await supabaseClient
                        .from('journal_entries').delete().in('id', journalIds);
                    if (entriesError) throw entriesError;
                }
            }

            // ---- 3. the invoice itself ----
            const { error: saleError } = await supabaseClient
                .from('sales')
                .delete()
                .eq('id', id);
            if (saleError) throw saleError;

            alert(`✅ ${invoiceNumber} deleted${isQuotationRecord ? '.' : '. Stock put back and accounting entries removed.'}`);
            searchSalesRecords(document.getElementById('retailSearchInput')?.value || '');
        } catch (error) {
            console.error('Error deleting sale:', error);
            alert('Error deleting sale: ' + error.message +
                '\n\nIf this says something partly went through, open the invoice again and press Delete once more -- ' +
                'the steps are safe to repeat.');
        }
    }

    // ============================================
    // GET SALE DATA (WITH STOCK VALIDATION)
    // ============================================
    async function getSaleData(status = 'COMPLETED', prefix = 'GRI') {
        const rows = posTableBody.querySelectorAll('tr');
        const items = [];
        let hasItems = false;
        let stockErrors = [];

        rows.forEach(row => {
            const itemSelect = row.querySelector('.retail-pos-item');
            const batchSelect = row.querySelector('.retail-pos-batch');
            const qtyInput = row.querySelector('.retail-pos-qty');
            const rateInput = row.querySelector('.retail-pos-rate');
            const packInput = row.querySelector('.retail-pos-pack-size');
            const taxInput = row.querySelector('.retail-pos-tax');
            const totalInput = row.querySelector('.retail-pos-total');
            const daysInput = row.querySelector('.retail-pos-days');
            // 🔥 FIX: this input exists in the HTML and the sticker
            // display already reads item.how_to_take -- but nothing ever
            // actually captured its value into the items array, so it
            // was always undefined and every sticker fell back to
            // "As directed" regardless of what was typed here.
            const howToTakeInput = row.querySelector('.retail-pos-how-to-take');

            const selectedBatch = batchSelect?.options[batchSelect.selectedIndex];

            if (itemSelect && itemSelect.value && batchSelect && batchSelect.value) {
                const qty = parseInt(qtyInput.value) || 0;
                if (qty > 0) {
                    hasItems = true;

                    const availableQty = parseInt(selectedBatch?.dataset?.qty) || 0;
                    if (qty > availableQty) {
                        stockErrors.push({
                            product: itemSelect.options[itemSelect.selectedIndex]?.text || 'Unknown',
                            batch: selectedBatch?.text || 'Unknown',
                            requested: qty,
                            available: availableQty
                        });
                    }

                    let costPerUnit = 0;
                    if (selectedBatch && selectedBatch.dataset && selectedBatch.dataset.cost) {
                        costPerUnit = parseFloat(selectedBatch.dataset.cost) || 0;
                    }

                    // 🔥 ADDED: bundle/kit products (e.g. "Maternity Pack") carry
                    // their recipe right here on the selected option (see
                    // populateBundleBatchOptions()) -- flagging it on the item lets
                    // saveTransaction() explode it into real component-batch
                    // deductions instead of decrementing this item's (anchor) batch_id
                    // directly, which is never real stock.
                    const isBundle = selectedBatch?.dataset?.isBundle === '1';
                    let bundleRecipe = null;
                    if (isBundle) {
                        try {
                            bundleRecipe = JSON.parse(selectedBatch.dataset.bundleRecipe || '[]');
                        } catch (e) {
                            console.error('Could not parse bundle recipe for item:', e);
                            bundleRecipe = [];
                        }
                    }

                    items.push({
                        product_id: itemSelect.value,
                        product_name: itemSelect.options[itemSelect.selectedIndex]?.text || '',
                        // 🔥 ADDED: for the new A4 invoice's Generic Name column
                        // (see buildInvoiceHTML() below) -- carried on the
                        // selected <option>'s data-generic attribute (see
                        // loadProductDropdowns()/loadProductDropdownsForRow()).
                        generic_name: itemSelect.options[itemSelect.selectedIndex]?.dataset.generic || '',
                        batch_id: batchSelect.value,
                        ...(isBundle ? { is_bundle: true, bundle_recipe: bundleRecipe } : {}),
                        // 🔥 FIX: this used to store the ENTIRE dropdown
                        // display text (e.g. "LOM001 (Exp: 31/12/2026) -
                        // 50 units"), leaking live stock quantity into
                        // every saved sale and printed invoice. Now
                        // stores just the actual batch code.
                        batch_number: batchSelect.options[batchSelect.selectedIndex]?.dataset.batchNumber || '',
                        // 🔥 ADDED: captured here (same dataset attribute
                        // the batch dropdown already carries -- see the
                        // "data-expiry" option markup above) purely so the
                        // printed invoice can show it per item.
                        expiry: batchSelect.options[batchSelect.selectedIndex]?.dataset.expiry || '',
                        qty: qty,
                        rate: parseFloat(rateInput.value) || 0,
                        pack_size: packInput.value || 'EACH',
                        tax_rate: parseFloat(taxInput.value) || 0,
                        total: parseFloat(totalInput.value) || 0,
                        days_supplied: parseInt(daysInput.value) || 0,
                        // 🔥 ADDED: NHIMA next collection date (invoice date + days - 3), saved so a reprint shows the same date
                        next_collection: currentClientType === 'NHIMA' ? nextCollectionISO(parseInt(daysInput.value) || 0) : '',
                        how_to_take: howToTakeInput?.value || '',
                        cost_per_unit: costPerUnit,
                        available_qty: availableQty
                    });
                }
            }
        });

        // 🔥 CHANGED: a Quotation for anyone other than NHIMA is allowed to
        // quote for more than what's currently in stock (prices/availability
        // can change by the time the customer comes back to actually buy) --
        // NHIMA never quotes at all (see the client-type switch above), so
        // this still blocks NHIMA unconditionally. The moment this same
        // data is saved as an actual completed sale (status !== 'QUOTATION'),
        // stock is enforced again here regardless of client type -- a real
        // sale can never go through over-stock.
        const stockCheckRequired = status !== 'QUOTATION' || currentClientType === 'NHIMA';
        if (stockCheckRequired && stockErrors.length > 0) {
            let errorMsg = '❌ Stock validation failed:\n\n';
            stockErrors.forEach(err => {
                errorMsg += `• ${err.product} (${err.batch}): Requested ${err.requested}, Available ${err.available}\n`;
            });
            errorMsg += '\nPlease adjust quantities or select different batches.';
            alert(errorMsg);
            return null;
        }

        if (!hasItems) {
            alert('Please add at least one item to the sale.');
            return null;
        }

        let customerData = {};
        let clientSubType = '';

        if (currentClientType === 'NHIMA') {
            const nhimaNumber = document.getElementById('retailNhimaNumber')?.value;
            const claimNumber = document.getElementById('retailClaimNumber')?.value.trim();
            // 🔥 ADDED: see the Bypass Number field's own comment in
            // retail/index.html. Either a real Claim Number or a
            // fingerprint-bypass number is enough to save the sale now --
            // the real claim number gets filled in later (Search Invoices
            // -> Edit) once NHIMA approves the bypass.
            const bypassNumber = document.getElementById('retailBypassNumber')?.value.trim();

            if (!nhimaNumber) {
                alert('Please select an NHIMA member.');
                return null;
            }
            if (!claimNumber && !bypassNumber) {
                alert('Please enter either the Claim Number, or -- if the fingerprint could not be used -- the Bypass Number for this NHIMA sale.');
                return null;
            }

            // 🔥 ADDED: claim numbers must be unique. Confirmed via a
            // real data investigation that two sales sharing a claim
            // number causes payments recorded against one to silently
            // get applied to both in the receivables calculation --
            // this stops the duplicate at the source rather than only
            // patching the calculation that reads it later. Only checked
            // for real sales (status !== QUOTATION) with an actual claim
            // number entered -- a draft quotation shouldn't be blocked by
            // a claim number that might still change before it's
            // finalized, and a bypass-only sale has no claim number yet
            // to check (checking an empty string would wrongly match
            // every other bypass-only sale that also has none yet).
            if (status !== 'QUOTATION' && claimNumber) {
                // 🔥 FIX: .maybeSingle() throws an error if MORE than one
                // row matches -- confirmed this is exactly what happens
                // here, since the existing data already has two sales
                // sharing this claim number from the original bug. The
                // error-handling below used to only log that error and
                // let the save continue anyway (fail-open) -- confirmed
                // via live data that this let two more duplicates through
                // right after this check was first added. Now uses a
                // query that tolerates any number of existing matches,
                // and blocks the save on any error instead of assuming
                // it's fine to proceed (fail-closed).
                // 🔥 FIX: when editing an existing sale, this same claim
                // number legitimately already exists on THIS row -- exclude
                // the row being edited from the check, otherwise saving an
                // edit with its own unchanged claim number always fails as
                // "already used" (by itself).
                let claimCheckQuery = supabaseClient
                    .from('sales')
                    .select('sale_id')
                    .eq('claim_number', claimNumber)
                    .neq('is_quotation', true);
                if (editingSaleDbId) {
                    claimCheckQuery = claimCheckQuery.neq('id', editingSaleDbId);
                }
                const { data: existingClaims, error: claimCheckError } = await claimCheckQuery.limit(1);

                if (claimCheckError) {
                    console.error('Error checking claim number uniqueness:', claimCheckError);
                    alert('Could not verify this Claim Number is unique. Please try again.');
                    return null;
                }
                if (existingClaims && existingClaims.length > 0) {
                    alert(`This Claim Number is already used on sale ${existingClaims[0].sale_id}. Each NHIMA claim number must be unique.`);
                    return null;
                }
            }

            // NHIMA amount check (see "NHIMA AMOUNT CHECK" above): at Save, compare
            // NHIMA's amount for this claim number with the invoice total.
            if (status !== 'QUOTATION' && claimNumber) {
                const chk = await nhimaSaveCheck(claimNumber, nhimaGrandTotal());
                if (!chk.proceed) return null;
            }

            customerData = {
                type: 'NHIMA',
                nhima_number: nhimaNumber,
                claim_number: claimNumber || null,
                bypass_number: bypassNumber || null,
                full_name: document.getElementById('retailCustomerName')?.value || '',
                nrc: document.getElementById('retailNrc')?.value || '',
                phone: document.getElementById('retailPhoneNumber')?.value || '',
                address: document.getElementById('retailAddress')?.value || ''
            };
            clientSubType = 'NHIMA';
        } else {
            const phone = document.getElementById('retailRegPhone')?.value;
            if (!phone) {
                alert('Please select a phone number.');
                return null;
            }
            customerData = {
                type: currentClientType,
                phone: phone,
                full_name: document.getElementById('retailRegName')?.value || '',
                address: document.getElementById('retailRegAddress')?.value || ''
            };
            clientSubType = currentClientType;
        }

        const paymentType = document.getElementById('retailPaymentType')?.value || 'Cash';
        const paymentNote = document.getElementById('retailPaymentNote')?.value || '';

        const subtotal = parseFloat(document.getElementById('retailSubtotal')?.textContent?.replace('K', '') || '0');
        const tax = parseFloat(document.getElementById('retailTotalTax')?.textContent?.replace('K', '') || '0');
        const grandTotal = parseFloat(document.getElementById('retailGrandTotal')?.textContent?.replace('K', '') || '0');

        const saleData = {
            type: status,
            prefix: prefix,
            client_type: 'RETAIL',
            client_sub_type: clientSubType,
            customer: customerData,
            items: items,
            payment: {
                type: paymentType,
                note: paymentNote,
                ...nhimaPaymentExtras()
            },
            totals: {
                subtotal: subtotal,
                tax: tax,
                grand_total: grandTotal
            },
            sale_id: document.getElementById('invoiceNumber')?.value || '',
            date: document.getElementById('invoiceDateTime')?.value || new Date().toLocaleString(),
            status: status,
            is_quotation: (status === 'QUOTATION')
        };

        return saleData;
    }

    // ============================================
    // SAVE TRANSACTION - WITH ACCOUNTING, CUSTOMER, AND sale_items SUPPORT
    // ============================================
    // SPEED (Oct 2026): after the sale + its items are saved, the stock
    // deduction and accounting check now finish IN THE BACKGROUND while the
    // invoice prints, instead of the cashier waiting for them first. These
    // track that background work so (a) the next sale's stock step waits
    // for the previous one to finish (no two stock updates on the same
    // batch at once), and (b) closing the page mid-way gives a warning.
    // ---------------------------------------------------------------
    // EDIT-SAFETY HELPERS (Oct 2026)
    // ---------------------------------------------------------------
    // Atomic stock change. Uses the database function adjust_batch_qty()
    // (total_qty = total_qty + delta, done inside the database) so two tills
    // touching the same batch at the same moment cannot overwrite each
    // other. Falls back to the old read-then-write only if the function is
    // not available. Returns { ok, failedIds }.
    async function adjustBatchStock(deltas) {
        const clean = (deltas || []).filter(d => d && d.batch_id && d.delta);
        if (clean.length === 0) return { ok: true, failedIds: [] };
        const { error } = await supabaseClient.rpc('adjust_batch_qty', { p_adjustments: clean });
        if (!error) return { ok: true, failedIds: [] };
        console.warn('adjust_batch_qty failed, using read/write fallback:', error);
        const failed = [];
        const { data: rows, error: fetchErr } = await supabaseClient
            .from('batches').select('id, total_qty').in('id', clean.map(d => d.batch_id));
        if (fetchErr) return { ok: false, failedIds: clean.map(d => d.batch_id) };
        await Promise.all(clean.map(async d => {
            const row = (rows || []).find(r => r.id === d.batch_id);
            if (!row) { failed.push(d.batch_id); return; }
            const { error: upErr } = await supabaseClient.from('batches')
                .update({ total_qty: row.total_qty + d.delta }).eq('id', d.batch_id);
            if (upErr) failed.push(d.batch_id);
        }));
        return { ok: failed.length === 0, failedIds: failed };
    }

    // Puts an invoice back exactly as it was before an edit-save started, after
    // a step of that save failed. ctx = { saleDbId, origRow, oldItems,
    // restoredDeltas, flags:{stockRestored,itemsDeleted,accountingReversed,
    // headerUpdated} }. Returns a list of anything that could NOT be undone.
    async function rollbackEditedSale(ctx) {
        const problems = [];
        const f = ctx.flags;
        try {
            if (f.headerUpdated || f.accountingReversed) {
                const { error } = await supabaseClient.rpc('reverse_sale_accounting', { p_sale_id: ctx.origRow.sale_id });
                if (error) problems.push('ledger: ' + error.message);
            }
            if (f.itemsDeleted) {
                await supabaseClient.from('sale_items').delete().eq('sale_id', ctx.saleDbId); // partial new lines, if any
                if (ctx.oldItems && ctx.oldItems.length > 0) {
                    const { error } = await supabaseClient.from('sale_items').insert(ctx.oldItems);
                    if (error) problems.push('invoice lines: ' + error.message);
                }
            }
            if (f.headerUpdated) {
                const { id, ...rest } = ctx.origRow;
                const { error } = await supabaseClient.from('sales').update(rest).eq('id', ctx.saleDbId);
                if (error) problems.push('invoice header: ' + error.message);
            } else if (f.accountingReversed) {
                // re-saving the unchanged type makes the database re-post the original entries
                const { error } = await supabaseClient.from('sales').update({ type: ctx.origRow.type }).eq('id', ctx.saleDbId);
                if (error) problems.push('ledger repost: ' + error.message);
            }
            if (f.stockRestored && ctx.restoredDeltas && ctx.restoredDeltas.length > 0) {
                const adj = await adjustBatchStock(ctx.restoredDeltas.map(d => ({ batch_id: d.batch_id, delta: -d.delta })));
                if (!adj.ok) problems.push('stock');
            }
        } catch (e) {
            problems.push('unexpected: ' + (e?.message || e));
        }
        return problems;
    }

    let retailBackgroundWork = Promise.resolve();
    let retailBackgroundPending = 0;
    window.addEventListener('beforeunload', (e) => {
        if (retailBackgroundPending > 0) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    async function saveTransaction(status, prefix) {
        // 🔥 FIX: root cause of the duplicate-invoice bug found on 11
        // September -- two NHIMA invoices for the same claim number,
        // ~0.3 seconds apart, both with full accounting entries and both
        // deducting stock (confirmed via a direct database investigation
        // and cleaned up there). The button-disable guard used to run
        // AFTER `await getSaleData(status, prefix)` -- but getSaleData()
        // itself does an async round trip (the claim-number uniqueness
        // check), so a fast double-click, or Ctrl+S landing twice, let a
        // SECOND saveTransaction() call start, run its own getSaleData(),
        // and pass its own uniqueness check -- all before the FIRST call
        // ever got around to disabling the buttons. Both then went on to
        // insert. Disabling here, as literally the first thing this
        // function does (before any `await`), closes that window
        // completely: this runs synchronously in one JS tick, so a
        // second click physically cannot land before the button is
        // already disabled -- and a disabled button never fires a click
        // event at all, including from the Ctrl+S shortcut's own
        // .click() call.
        const isQuotation = (status === 'QUOTATION');
        const activeBtn = isQuotation ? quoteBtn : saveBtn;
        const otherBtn = isQuotation ? saveBtn : quoteBtn;

        // Already mid-save from an earlier click/keypress that hasn't
        // finished yet -- ignore this one rather than starting a second
        // save in parallel.
        if (activeBtn?.disabled) return;

        const activeLabel = activeBtn?.querySelector('.btn-label');
        const originalLabelText = activeLabel?.textContent;
        const activeIcon = activeBtn?.querySelector('i');
        const originalIconClass = activeIcon?.className;

        if (activeBtn) activeBtn.disabled = true;
        if (otherBtn) otherBtn.disabled = true;
        if (activeLabel) activeLabel.textContent = 'Saving...';
        if (activeIcon) activeIcon.className = 'fa-solid fa-spinner fa-spin';

        try {
            const saleData = await getSaleData(status, prefix);
            if (!saleData) return;

            if (currentClientType === 'NHIMA') {
                if (!saleData.customer.nhima_number) {
                    alert('Please select an NHIMA member.');
                    return;
                }
            } else {
                if (!saleData.customer.phone) {
                    alert('Please select a phone number.');
                    return;
                }
            }

            let customerId = await ensureCustomerExists(saleData.customer, currentClientType);

            if (!customerId && currentClientType === 'NHIMA' && saleData.customer.nhima_number) {
                const { data: existingCustomer } = await supabaseClient
                    .from('customers')
                    .select('id')
                    .eq('nhima_number', saleData.customer.nhima_number)
                    .maybeSingle();

                if (existingCustomer) {
                    customerId = existingCustomer.id;
                    console.log(`✅ Found existing customer by NHIMA number: ${customerId}`);
                }
            }

            if (!customerId && !isQuotation) {
                console.error('❌ Failed to create/retrieve customer');
                if (currentClientType === 'NHIMA') {
                    await syncNhimaMemberToCustomers(true);
                    const retryCustomerId = await ensureCustomerExists(saleData.customer, currentClientType);
                    if (!retryCustomerId) {
                        alert('❌ Could not create customer record. Please try again.');
                        return;
                    }
                    customerId = retryCustomerId;
                } else {
                    alert('❌ Could not create customer record. Please ensure the customer exists.');
                    return;
                }
            }

            const dbRecord = {
                sale_id: saleData.sale_id,
                type: saleData.type,
                prefix: saleData.prefix,
                client_type: saleData.client_type,
                client_sub_type: saleData.client_sub_type,
                customer_data: saleData.customer,
                customer_id: customerId || null,
                claim_number: saleData.customer.claim_number || null,
                bypass_number: saleData.customer.bypass_number || null,
                items: saleData.items,
                payment: saleData.payment,
                subtotal: saleData.totals.subtotal,
                tax: saleData.totals.tax,
                grand_total: saleData.totals.grand_total,

                // 🔥 NHIMA claims are stored as "Pending" — the sale itself is
                // operationally complete (stock deducted, invoice printed,
                // accounting entries posted below) but NHIMA hasn't actually
                // accepted/paid the claim yet. It only moves to Paid / Partial /
                // Rejected once the NHIMA settlement CSV is uploaded and
                // processed in the Receivables module. Quotations are left
                // untouched since they aren't real claims yet.
                status: (saleData.client_sub_type === 'NHIMA' && !isQuotation)
                    ? 'Pending'
                    : saleData.status,

                is_quotation: isQuotation,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            };

            console.log('💾 Saving sale with customer_id:', customerId);

            // 🔥 FIX: editing an existing invoice (editingSaleDbId set by
            // loadSaleForEdit()) must UPDATE that row, never insert a new
            // one. Previously this branch didn't exist at all -- every save
            // was an insert, so re-saving an edited sale hit the sale_id
            // unique constraint, minted a brand-new sale_id in the catch
            // block below, and inserted a second, separate sale for the
            // same real-world transaction. That left the original row
            // behind as an orphan, deducted stock a second time, and
            // posted a second set of accounting entries.
            //
            // Fix: before writing the row, undo exactly what the ORIGINAL
            // save did -- restore the stock it deducted, and remove its old
            // sale_items and journal entries (matched by reference, which
            // carries the invoice's sale_id string, e.g. "GRI-2026-...-COGS"
            // for the COGS leg) -- then let the rest of this function
            // re-apply stock deduction and accounting entries fresh for the
            // edited items, exactly as it already does for a normal new
            // sale. Net effect: one clean, correct final state, same as if
            // this were the only save that ever happened.
            let editCtx = null;
            if (editingSaleDbId) {
                // Snapshot the invoice exactly as it is now, so that if any step
                // below fails everything can be put back (see rollbackEditedSale).
                const { data: origRow, error: origRowError } = await supabaseClient
                    .from('sales').select('*').eq('id', editingSaleDbId).single();
                if (origRowError || !origRow) {
                    alert('❌ Could not load the original invoice to edit it safely. Nothing was changed.\n' + (origRowError?.message || ''));
                    return;
                }
                // Stock was only ever taken for a real (non-quotation) completed sale, so
                // only then is there anything to put back.
                const originalWasDeducted = origRow.type === 'COMPLETED' && !origRow.is_quotation;

                const { data: oldItems, error: oldItemsError } = await supabaseClient
                    .from('sale_items')
                    .select('*')
                    .eq('sale_id', editingSaleDbId);

                if (oldItemsError) {
                    console.error('Error loading original sale items for edit:', oldItemsError);
                    alert('❌ Could not load the original invoice to edit it safely. Nothing was changed.\n' + oldItemsError.message);
                    return;
                }

                editCtx = { saleDbId: editingSaleDbId, origRow, oldItems: oldItems || [], restoredDeltas: [],
                    flags: { stockRestored: false, itemsDeleted: false, accountingReversed: false, headerUpdated: false } };

                if (oldItems && oldItems.length > 0 && originalWasDeducted) {
                    // 🔥 ADDED: a bundle/kit line's batch_id points at its anchor
                    // batch (not real stock -- see that row's insert comment), so
                    // restoring it there would do nothing useful. Detect which of
                    // the old lines were bundles and restore their RECIPE quantity
                    // to the real component products instead.
                    const productIds = [...new Set(oldItems.map(i => i.product_id))];
                    const { data: productFlags } = await supabaseClient
                        .from('products')
                        .select('id, is_bundle')
                        .in('id', productIds);
                    const bundleProductIds = new Set((productFlags || []).filter(p => p.is_bundle).map(p => p.id));

                    const qtyToRestoreByBatch = new Map();
                    const bundleOldItems = [];
                    for (const item of oldItems) {
                        if (bundleProductIds.has(item.product_id)) {
                            bundleOldItems.push(item);
                            continue;
                        }
                        const packQty = item.pack_size === 'EACH' ? 1 : (parseInt(item.pack_size) || 1);
                        qtyToRestoreByBatch.set(item.batch_id, (qtyToRestoreByBatch.get(item.batch_id) || 0) + item.quantity * packQty);
                    }

                    if (bundleOldItems.length > 0) {
                        const { data: recipeRows } = await supabaseClient
                            .from('bundle_components')
                            .select('bundle_product_id, component_product_id, qty_per_bundle')
                            .in('bundle_product_id', [...new Set(bundleOldItems.map(i => i.product_id))]);

                        const restoreByComponent = new Map();
                        for (const item of bundleOldItems) {
                            for (const r of (recipeRows || []).filter(r => r.bundle_product_id === item.product_id)) {
                                restoreByComponent.set(r.component_product_id, (restoreByComponent.get(r.component_product_id) || 0) + item.quantity * r.qty_per_bundle);
                            }
                        }

                        if (restoreByComponent.size > 0) {
                            // Credit it back to whichever real batch is currently
                            // earliest-expiry for that component -- batches of the
                            // same product are fungible for total-stock purposes,
                            // so this is correct even if it wasn't literally the
                            // exact batch the original sale drew from.
                            const { data: compBatches } = await supabaseClient
                                .from('batches')
                                .select('id, product_id, total_qty')
                                .in('product_id', [...restoreByComponent.keys()])
                                .order('expiry_date', { ascending: true });
                            for (const [componentId, qty] of restoreByComponent.entries()) {
                                const target = (compBatches || []).find(b => b.product_id === componentId);
                                if (target) {
                                    qtyToRestoreByBatch.set(target.id, (qtyToRestoreByBatch.get(target.id) || 0) + qty);
                                } else {
                                    console.warn(`Could not restore ${qty} units to component ${componentId} -- no batch found (all batches for it may have hit 0 stock).`);
                                }
                            }
                        }
                    }

                    editCtx.restoredDeltas = [...qtyToRestoreByBatch.entries()].map(([batch_id, delta]) => ({ batch_id, delta }));
                    const restoreResult = await adjustBatchStock(editCtx.restoredDeltas);
                    if (!restoreResult.ok) {
                        // put back whatever part did go through, then stop
                        const partial = editCtx.restoredDeltas.filter(d => !restoreResult.failedIds.includes(d.batch_id));
                        await adjustBatchStock(partial.map(d => ({ batch_id: d.batch_id, delta: -d.delta })));
                        alert('❌ Could not put the old stock back, so the edit was stopped. NOTHING was changed. Please try again.');
                        return;
                    }
                    editCtx.flags.stockRestored = true;
                }

                const { error: delItemsError } = await supabaseClient.from('sale_items').delete().eq('sale_id', editingSaleDbId);
                if (delItemsError) {
                    const undo = await rollbackEditedSale(editCtx);
                    alert('❌ Could not replace the invoice lines, so the edit was stopped and undone.' + (undo.length ? '\nCould NOT undo: ' + undo.join('; ') + ' -- tell an admin.' : '\nNothing was changed.'));
                    return;
                }
                editCtx.flags.itemsDeleted = true;

                // Remove the old accounting entries through a database function: only an
                // Admin may delete ledger rows directly, so doing it from the browser
                // silently did nothing for everybody else and left the OLD amounts in
                // the books. The function lets any till role do this for a sale it is
                // editing and records who did it.
                const { error: reverseError } = await supabaseClient.rpc('reverse_sale_accounting', { p_sale_id: saleData.sale_id });
                if (reverseError) {
                    const undo = await rollbackEditedSale(editCtx);
                    alert('❌ Could not update the accounting entries, so the edit was stopped and undone.\n' + reverseError.message + (undo.length ? '\nCould NOT undo: ' + undo.join('; ') + ' -- tell an admin.' : '\nNothing was changed.'));
                    return;
                }
                editCtx.flags.accountingReversed = true;
            }

            let savedData;
            try {
                if (editingSaleDbId) {
                    // 🔥 FIX: dbRecord (built above) always carries
                    // `created_at: new Date().toISOString()` because that's
                    // correct for a brand-new sale -- but this same object
                    // was also being sent as-is to `.update()` when editing
                    // an EXISTING invoice, which silently overwrote the
                    // original invoice's created_at with "right now". That
                    // moved the invoice's date on every screen and report
                    // that reads created_at (the invoice list, receivables,
                    // any date-based report) to the day it was last edited,
                    // not the day the patient actually collected the
                    // medicine -- e.g. editing a Bypass -> Claim change on
                    // Sep 17 made a Sep 3 collection look like it happened
                    // on Sep 17. Fix: strip created_at from the payload for
                    // an edit, so the original collection date/time is left
                    // exactly as it was. `updated_at` is intentionally still
                    // refreshed below (via dbRecord) -- that one SHOULD
                    // reflect when the edit happened, it's a separate field
                    // from created_at.
                    const { created_at, ...updateRecord } = dbRecord;
                    const { data, error } = await supabaseClient
                        .from('sales')
                        .update(updateRecord)
                        .eq('id', editingSaleDbId)
                        .select();

                    if (error) throw new Error(error.message);
                    if (!data || data.length === 0) {
                        const undo = await rollbackEditedSale(editCtx);
                        alert('❌ Could not find the original invoice to update. The edit was undone.' + (undo.length ? '\nCould NOT undo: ' + undo.join('; ') + ' -- tell an admin.' : ''));
                        return;
                    }
                    editCtx.flags.headerUpdated = true;
                    savedData = data;
                } else {
                    const { data, error } = await supabaseClient
                        .from('sales')
                        .insert([dbRecord])
                        .select();

                    if (error) {
                        if (error.code === '23505' || error.message?.includes('duplicate key')) {
                            console.log('⚠️ Duplicate key error, regenerating sale_id...');

                            const timestamp = Date.now().toString().slice(-6);
                            const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
                            const newSaleId = `${prefix || 'GRI'}-${new Date().getFullYear()}-${timestamp}-${random}`;

                            document.getElementById('invoiceNumber').value = newSaleId;
                            const display = document.getElementById('saleIdDisplay');
                            if (display) display.textContent = `Invoice #: ${newSaleId}`;

                            dbRecord.sale_id = newSaleId;
                            saleData.sale_id = newSaleId;

                            const { data: retryData, error: retryError } = await supabaseClient
                                .from('sales')
                                .insert([dbRecord])
                                .select();

                            if (retryError) throw new Error('Failed to save (Retry): ' + retryError.message);
                            savedData = retryData;
                        } else {
                            throw new Error(error.message);
                        }
                    } else {
                        savedData = data;
                    }
                }
            } catch (dbError) {
                console.error('Database error:', dbError);
                retailCustomerIdCache.clear(); // in case a stale customer id was the cause
                if (editCtx) {
                    const undo = await rollbackEditedSale(editCtx);
                    alert('❌ Error saving the edit -- it was undone and the invoice is as it was before:\n' + dbError.message + (undo.length ? '\nCould NOT undo: ' + undo.join('; ') + ' -- tell an admin.' : ''));
                    return;
                }
                alert('❌ Error saving transaction:\n' + dbError.message);
                return;
            }

            // ============================================
            // Insert into sale_items table
            // ============================================
            if (saleData.items && saleData.items.length > 0) {
                const saleItemsData = saleData.items.map(item => ({
                    sale_id: savedData[0].id, // Use the database UUID, not the string sale_id
                    product_id: item.product_id,
                    batch_id: item.batch_id,
                    quantity: item.qty,
                    unit_price: item.rate,
                    pack_size: item.pack_size,
                    tax_rate: item.tax_rate,
                    total: item.total,
                    days_supplied: item.days_supplied || 0,
                    cost_per_unit: item.cost_per_unit || 0
                }));

                const { error: itemError } = await supabaseClient
                    .from('sale_items')
                    .insert(saleItemsData);

                // 🔥 CRITICAL ROLLBACK: If sale_items fails, delete the main sale record
                if (itemError) {
                    console.error('❌ Failed to save sale items:', itemError);
                    if (editCtx) {
                        // EDITING: never delete the original invoice -- undo the edit instead.
                        const undo = await rollbackEditedSale(editCtx);
                        alert('❌ Failed to save the edited invoice lines, so the edit was undone and the invoice is as it was.\nError: ' + itemError.message + (undo.length ? '\nCould NOT undo: ' + undo.join('; ') + ' -- tell an admin.' : ''));
                        return;
                    }
                    await supabaseClient.from('sales').delete().eq('id', savedData[0].id);
                    alert('❌ Failed to save sale items. Transaction cancelled.\nError: ' + itemError.message);
                    return;
                } else {
                    console.log(`✅ Inserted ${saleItemsData.length} items into sale_items table.`);
                }
            }

            // Update stock for COMPLETED sales only
            // NOTE: `status` here is still the original function parameter
            // ('COMPLETED' for the Save button), NOT the dbRecord.status value
            // that was overridden to 'Pending' for NHIMA above — so stock
            // deduction and accounting entries still fire for NHIMA sales
            // exactly as before.
            if (status === 'COMPLETED' && !isQuotation) {
                // 🔥 PERF FIX: this used to fetch-then-update stock one
                // batch at a time inside a `for...of` loop -- 2 sequential
                // network round-trips PER LINE ITEM, one after another, all
                // before the sale even finished saving. A 10-item sale
                // meant waiting on 20 round-trips in a row. Now: (1) qty to
                // deduct is aggregated per batch_id first, so a batch that
                // appears on more than one line is only read/written once
                // for its combined total, (2) all batches are fetched in a
                // SINGLE query instead of one per item, (3) the updates are
                // fired together with Promise.all() instead of one-by-one,
                // and (4) this whole stock step now runs CONCURRENTLY with
                // posting the accounting entries below, instead of waiting
                // for it to finish first -- the two don't depend on each
                // other's writes.
                const previousBackgroundWork = retailBackgroundWork;
                const stockUpdatePromise = (async () => {
                    // Wait for the previous sale's background stock/accounting
                    // work (usually already finished) before touching stock.
                    await previousBackgroundWork;
                    const stockProblems = []; // human-readable list of what did NOT go through
                    const describeBatches = (ids) => {
                        const names = [];
                        for (const it of saleData.items) {
                            if (!it.is_bundle && ids.includes(it.batch_id)) names.push(`${it.product_name || 'item'} x${it.qty}`);
                        }
                        return names.length ? names.join(', ') : 'unknown items';
                    };
                    const qtyByBatch = new Map();
                    const bundleItems = [];
                    for (const item of saleData.items) {
                        // 🔥 ADDED: bundle/kit items (e.g. "Maternity Pack") point at
                        // an anchor batch that is NOT real stock (see its insert
                        // comment) -- skip the normal per-item deduction for these
                        // and explode them into real component-batch deductions
                        // below instead.
                        if (item.is_bundle) {
                            bundleItems.push(item);
                            continue;
                        }
                        const totalQtyToDeduct = item.qty * (item.pack_size === 'EACH' ? 1 : parseInt(item.pack_size) || 1);
                        qtyByBatch.set(item.batch_id, (qtyByBatch.get(item.batch_id) || 0) + totalQtyToDeduct);
                    }

                    if (bundleItems.length > 0) {
                        const neededByComponent = new Map(); // component_product_id -> total units needed
                        for (const item of bundleItems) {
                            for (const comp of (item.bundle_recipe || [])) {
                                const key = comp.component_product_id;
                                neededByComponent.set(key, (neededByComponent.get(key) || 0) + item.qty * comp.qty_per_bundle);
                            }
                        }

                        const componentIds = [...neededByComponent.keys()];
                        if (componentIds.length > 0) {
                            const { data: compBatches, error: compFetchError } = await supabaseClient
                                .from('batches')
                                .select('id, product_id, total_qty')
                                .in('product_id', componentIds)
                                .gt('total_qty', 0)
                                .order('expiry_date', { ascending: true });

                            if (compFetchError) {
                                console.error('Bundle component batch fetch error:', compFetchError);
                                stockProblems.push('bundle/kit component stock could not be read, so those components were not deducted');
                            } else {
                                // Track how much of each fetched batch is still free
                                // to allocate -- starts at its live total_qty minus
                                // whatever this SAME sale already earmarked for it
                                // via a normal (non-bundle) line on that batch, so a
                                // product sold both standalone and as a bundle
                                // component in one sale can't be double-allocated
                                // past what's really there.
                                const freeInBatch = new Map();
                                for (const b of (compBatches || [])) {
                                    freeInBatch.set(b.id, b.total_qty - (qtyByBatch.get(b.id) || 0));
                                }

                                for (const [componentId, neededUnits] of neededByComponent.entries()) {
                                    let remaining = neededUnits;
                                    const theseBatches = (compBatches || []).filter(b => b.product_id === componentId);
                                    for (const b of theseBatches) {
                                        if (remaining <= 0) break;
                                        const free = freeInBatch.get(b.id) || 0;
                                        if (free <= 0) continue;
                                        const take = Math.min(remaining, free);
                                        qtyByBatch.set(b.id, (qtyByBatch.get(b.id) || 0) + take);
                                        freeInBatch.set(b.id, free - take);
                                        remaining -= take;
                                    }
                                    if (remaining > 0) {
                                        console.warn(`Bundle sale: component ${componentId} short by ${remaining} units -- sold anyway, its stock may go negative.`);
                                    }
                                }
                            }
                        }
                    }

                    const batchIds = [...qtyByBatch.keys()];
                    if (batchIds.length === 0) return stockProblems;

                    const { data: batches, error: fetchError } = await supabaseClient
                        .from('batches')
                        .select('id, total_qty')
                        .in('id', batchIds);

                    if (fetchError) {
                        console.error('Stock fetch error:', fetchError);
                        stockProblems.push(`stock could not be read, nothing deducted for: ${describeBatches(batchIds)}`);
                        return stockProblems;
                    }

                    const dedAdj = await adjustBatchStock((batches || []).map(b => ({ batch_id: b.id, delta: -(qtyByBatch.get(b.id) || 0) })));
                    if (!dedAdj.ok) {
                        for (const failedId of dedAdj.failedIds) {
                            stockProblems.push(`not deducted: ${describeBatches([failedId])}`);
                        }
                    }
                    return stockProblems;
                })();

                // 🔥 CHANGED: accounting entries are now posted SERVER-SIDE
                // by a Postgres trigger (post_retail_sale_accounting(),
                // migration server_side_retail_sale_accounting_trigger) the
                // instant this sale row is inserted -- in the same DB
                // transaction, running as the database itself. That's
                // immune to the browser-session/token-timing gap that was
                // causing this exact insert to get rejected by RLS all
                // morning on 2026-09-05 (proven via Postgres logs: 92
                // rejections, stopping the instant a fresh login occurred).
                // This no longer POSTS from the client -- it just confirms
                // the trigger did its job, and only falls back to the old
                // client-side createSaleAccountingEntries() in the unlikely
                // case it didn't (e.g. the trigger gets disabled by a future
                // change). Checking first, instead of always calling
                // createSaleAccountingEntries() directly, is what prevents
                // this from creating a SECOND, duplicate journal entry
                // alongside the trigger's on every normal sale.
                const accountingPromise = (async () => {
                    try {
                        // 🔥 FIX: journal_entries' own SELECT policy only
                        // allows Admin/Accountant/Manager -- most till
                        // staff are Cashiers, so a plain
                        // `.from('journal_entries').select()` here would
                        // come back empty for them even when the trigger
                        // DID post the entry, wrongly triggering the
                        // client-side fallback below and creating a
                        // DUPLICATE entry on every sale. This RPC
                        // (SECURITY DEFINER, returns only a boolean) is
                        // readable by any authenticated role regardless of
                        // that policy.
                        const { data: alreadyPosted, error: checkError } = await supabaseClient
                            .rpc('sale_accounting_entry_exists', { p_sale_id: saleData.sale_id });

                        if (checkError) throw checkError;
                        if (alreadyPosted) return true; // server-side trigger already posted it

                        console.warn(`⚠️ No server-side accounting entry found for ${saleData.sale_id} -- falling back to client-side posting.`);
                        return await createSaleAccountingEntries(saleData, savedData);
                    } catch (accError) {
                        console.error('Accounting entry error:', accError);
                        return false;
                    }
                })();

                // SPEED (Oct 2026): stock + accounting now finish in the
                // background -- the invoice prints as soon as the sale and
                // its items are saved. If ANYTHING in this step fails, a
                // red banner stays on screen saying exactly what did not
                // go through (same banner the accounting failure used).
                // Editing an existing invoice still waits for it (below).
                const afterSaleWork = (async () => {
                    try {
                        let stockProblems = [];
                        let accountingOk = true;
                        try {
                            const [stockResult, accResult] = await Promise.all([
                                stockUpdatePromise.catch(e => {
                                    console.error('Stock step crashed:', e);
                                    return [`stock step failed unexpectedly (${e?.message || e}) -- check stock for this sale's items`];
                                }),
                                accountingPromise
                            ]);
                            stockProblems = Array.isArray(stockResult) ? stockResult : [];
                            accountingOk = accResult;
                        } catch (e) {
                            console.error('After-sale step crashed:', e);
                            accountingOk = false;
                        }

                        const esc = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
                        const failed = [];
                        if (stockProblems.length > 0) {
                            failed.push(`<strong>STOCK was NOT fully deducted:</strong> ${stockProblems.map(esc).join('; ')}`);
                        }
                        if (accountingOk === false) {
                            failed.push('<strong>ACCOUNTING entries were NOT posted</strong> (often a stale login session -- try logging out and back in)');
                        }
                        if (failed.length > 0) {
                            showPersistentFailureBanner(
                                `⚠️ Sale ${esc(saleData.sale_id)} was saved and the invoice printed, but: ${failed.join(' &nbsp;|&nbsp; ')}. ` +
                                `Tell an admin so this can be corrected.`
                            );
                        }
                    } catch (e) {
                        console.error('After-sale reporting failed:', e);
                    }
                })();

                retailBackgroundPending++;
                retailBackgroundWork = afterSaleWork.finally(() => { retailBackgroundPending--; });
                // Editing an existing invoice is rarer and has already
                // restored/removed the old stock + journals above, so keep
                // that path fully sequential (wait for it to finish).
                if (editingSaleDbId) await afterSaleWork;
            } else {
                console.log('Quotation saved - stock not affected');
            }

            currentSaleData = saleData;
            lastSavedSaleData = saleData;
            window.currentPrintData = saleData;

            // ============================================
            // CLEANUP & UI RESET
            // ============================================
            // 🔥 CHANGED: the "Would you like to print the invoice?"
            // confirmation popup is gone -- a completed sale now prints
            // straight away, same as a quotation already did. In its
            // place, the isolated queue-bridge script appended at the
            // bottom of this file shows a "Send to Dispatch" popup
            // instead -- but ONLY when this sale is tied to a patient
            // token queue ticket (i.e. the cashier got here via "Open in
            // POS" on the queue bar). A normal walk-in sale with no
            // ticket gets no popup at all, just the print.
            await new Promise(resolve => setTimeout(resolve, 100));
            printSale();

            if (status === 'COMPLETED' && !isQuotation && typeof window.__onRetailSaleSaved === 'function') {
                window.__onRetailSaleSaved();
            }

            resetCustomerFields();
            resetPOSTable();
            generateNextSaleId();
            updateDateTime();

        } catch (error) {
            console.error('Error saving transaction:', error);
            alert('❌ Error saving transaction:\n' + error.message);
        } finally {
            // 🔥 ADDED: guaranteed to run whether the save succeeded or
            // threw -- both buttons are always left usable again, never
            // stuck disabled from an error partway through.
            if (activeBtn) activeBtn.disabled = false;
            if (otherBtn) otherBtn.disabled = false;
            if (activeLabel && originalLabelText) activeLabel.textContent = originalLabelText;
            if (activeIcon && originalIconClass) activeIcon.className = originalIconClass;
        }
    }

    // ============================================
    // PRINT FUNCTIONS
    // ============================================
    // 🔥 CHANGED: the sticker/label print step that used to chain after this
    // (a second "print medicine labels?" prompt) has been removed from POS
    // entirely. Label printing now happens exclusively from the Dispensing
    // screen (Dashboard -> Dispensing), which lists sales pending labels via
    // sales.labels_printed_at and lets a dispenser reprint any invoice by
    // number -- decoupled from the cashier's save/checkout flow so a busy
    // till never blocks on a slow or jammed label printer.
    // 🔥 REMOVED: showPrintDialog() -- the "Would you like to print the
    // invoice?" confirmation popup. A completed sale now prints
    // automatically instead (see the save handler above); the
    // #retailPrintModal DOM shell it used to drive is now repurposed by
    // the queue-bridge script at the bottom of this file for the "Send
    // to Dispatch" popup instead.

    // 🔥 CLEANUP: printSale() and pdfSale() used to each carry their own copy of
    // this ~70-line invoice HTML string. Consolidated into one builder so both
    // stay in sync. Output is identical to before.
    // 🔥 ADDED: defensively strips any "- XX units" suffix that might
    // still be present on batch_number for sales saved BEFORE the fix
    // to how batch_number gets captured (see the items.push() code) --
    // that fix only prevents this going forward, it doesn't retroactively
    // clean already-saved sales.
    function cleanBatchDisplay(batchNumber) {
        if (!batchNumber) return '';
        return batchNumber.replace(/\s*-\s*(⚠️\s*)?\d+\s*units?(\s*\(Low Stock\))?\s*$/i, '').trim();
    }

    // 🔥 CHANGED (2nd pass): back to a real HTML <table> -- the previous
    // plain-text <pre> version was built specifically to survive
    // Windows' "Generic / Text Only" print driver (which strips out all
    // CSS/HTML and just extracts raw characters, squashing table cells
    // together with no space between them). That driver is meant for
    // printers that genuinely cannot render graphics at all. Most 80mm
    // thermal receipt printers actually DO ship a real, graphics-capable
    // driver (an "XP-58/80", "POS-80", or the printer's own branded
    // driver, usually from the manufacturer's install disc/website,
    // separate from the plain "Generic / Text Only" option Windows
    // offers by default) -- picking that driver instead lets the printer
    // rasterize the page exactly like any other printer, so a real
    // table with borders and bold text prints correctly. If your
    // printer genuinely has no such driver, say so and this goes back to
    // the padded plain-text layout -- just ask.
    //
    // Columns are deliberately compact per the pharmacy's own spec:
    // Item / Batch (+ expiry in the same cell) / Tax% / Days Supply /
    // Rate / Qty / Subtotal. "Pack" was dropped -- it's always "EACH"
    // for NHIMA, so printing it added nothing but width, which matters
    // a lot on a narrow receipt.
    // 🔥 CHANGED (thermal 80mm receipt -> A4 sheet): by request, now that
    // retail is printing on A4 paper instead of a thermal receipt roll.
    // Restyled after the same black-and-white, print-friendly A4 table
    // layout already proven out for wholesale's invoice (see
    // buildWholesaleCopyHTML() in wholesale/index.js -- doc-header /
    // doc-title-row / info-row / table structure, same CSS class names,
    // same "pure black instead of a color" choice so a monochrome printer
    // never dithers a fill into a muddy grey), adapted for retail's own
    // columns: Item Name / Generic Name / Batch Number (Expiry Date) /
    // Pack Size / Qty / Rate / Total / Days Supply / Dosage -- exactly the
    // set requested, in that order. Pack Size doesn't need any special
    // handling here to come out as "EACH" for NHIMA vs the saved value for
    // everyone else -- updateRowRate() already sets item.pack_size that
    // way at the point of sale (NHIMA always 'EACH', others get the
    // batch's real pack size), so this just prints whatever was saved.
    // ONLINE INVOICE v1: logo used on the printed invoice of Online sales
const ONLINE_INVOICE_LOGO_URL = window.location.origin + '/assets/images/griffins-medicals-online-logo.png';

    // LOGO ON EVERY RETAIL INVOICE / QUOTATION: same crest + name, only the
    // small line under it changes with the type of sale (Online = delivery,
    // NHIMA = motto, Staff = staff sales, everything else = retail).
    function retailInvoiceLogoUrl(subType) {
        const base = window.location.origin + '/assets/images/';
        switch (String(subType || '').toUpperCase()) {
            case 'ONLINE': return ONLINE_INVOICE_LOGO_URL;
            case 'NHIMA': return base + 'griffins-medicals-nhima-logo.png';
            case 'STAFF': return base + 'griffins-medicals-staff-logo.png';
            default: return base + 'griffins-medicals-retail-logo.png';
        }
    }

function buildInvoiceHTML(saleData) {
        // 🔥 FIX: this used to always say "Invoice #:" even for a
        // quotation, which made no sense on a document that isn't an
        // invoice yet. The underlying number was already correctly
        // different (QGR- prefix vs GRI-), only the label was wrong.
        const isQuotation = saleData.is_quotation;
        const docLabel = isQuotation ? 'Quotation' : 'Invoice';
    const invoiceLogoUrl = retailInvoiceLogoUrl(saleData.client_sub_type);

        return `<!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <!-- 🔥 the printed page's title/URL is what some browsers'
                     "headers and footers" print option stamps at the top
                     and bottom of the page (that stray "about:blank ...
                     1/1" line) -- naming it after the pharmacy at least
                     makes that stamp useful instead of meaningless.
                     Turning that stamp off entirely is a print-dialog
                     setting on the printing computer, not something this
                     page can control: in the print dialog, open "More
                     settings" and uncheck "Headers and footers" -- most
                     browsers remember that choice for next time. -->
                <title>${companySettings.retail_company_name} - ${docLabel} ${saleData.sale_id}</title>
                <style>
                    * { box-sizing: border-box; }
                    body { font-family: Arial, Helvetica, sans-serif; padding: 30px; max-width: 800px; margin: 0 auto; color: #1e293b; }

                    .doc-header { border-bottom: 3px solid #000000; padding-bottom: 14px; margin-bottom: 14px; }
                    .company-block h1 { margin: 0; color: #000000; font-size: 1.4rem; letter-spacing: 0.02em; }
                    .company-block p { margin: 3px 0 0; color: #64748b; font-size: 0.85rem; }

                    .doc-title-row { margin-bottom: 16px; }
                    .doc-title { font-size: 2rem; font-weight: 800; color: #000000; letter-spacing: 0.03em; }
                    .quotation-badge { display: inline-block; background: #000000; color: white; padding: 3px 14px; border-radius: 10px; font-weight: bold; font-size: 0.8rem; margin-left: 12px; vertical-align: middle; }

                    .info-row { display: flex; justify-content: space-between; gap: 20px; margin-bottom: 20px; }
                    .info-box { background: #f1f5f9; border-radius: 6px; padding: 12px 16px; font-size: 0.85rem; line-height: 1.7; flex: 1; }
                    .bill-to { text-align: right; font-size: 0.85rem; line-height: 1.6; flex: 1; }

                    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 0.78rem; }
                    th { background: #000000; color: white; padding: 8px 6px; text-align: left; font-weight: 600; }
                    th.text-right { text-align: right; }
                    th.text-center { text-align: center; }
                    td { padding: 8px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
                    tbody tr:nth-child(even) { background: #f8fafc; }
                    .text-right { text-align: right; }
                    .text-center { text-align: center; }

                    .totals-box { max-width: 300px; margin-left: auto; margin-bottom: 24px; }
                    .totals-row { display: flex; justify-content: space-between; padding: 6px 12px; font-size: 0.9rem; }
                    .totals-row.grand { background: #000000; color: white; font-weight: bold; font-size: 1rem; border-radius: 4px; margin-top: 4px; }

                    .collection-note { border: 2px solid #000000; border-radius: 6px; padding: 9px 12px; font-size: 0.85rem; margin: 0 0 20px; line-height: 1.5; }
                    .collection-note strong { display: block; margin-bottom: 3px; }

                    .footer-note { border-top: 1px solid #e2e8f0; padding-top: 16px; font-size: 0.85rem; color: #334155; text-align: center; }
                    .footer-note p { margin: 0 0 6px; line-height: 1.6; }

                    @media print { @page { size: A4; margin: 12mm; } body { margin: 0; padding: 0; max-width: none; } }

        /* ===== LOGO INVOICE: black & white, logo header (all retail invoices and quotations) ===== */
        .logo-invoice, .logo-invoice * { color: #000 !important; background: #fff !important; background-image: none !important; box-shadow: none !important; }
        .logo-invoice .doc-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 3px solid #000; padding-bottom: 8px; margin-bottom: 12px; }
        .logo-invoice .company-block.with-logo { display: flex; align-items: center; gap: 14px; }
        .logo-invoice .brand-logo { width: 165px; height: auto; flex: none; display: block; }
        .logo-invoice .company-text p { margin: 2px 0 0; font-size: 0.8rem; line-height: 1.35; }
        .logo-invoice .doc-title-row { display: none; }
        .logo-invoice .header-title { font-size: 1.9rem; font-weight: 800; letter-spacing: 0.05em; text-align: right; }
        .logo-invoice .quotation-badge { border: 1.5px solid #000; }
        .logo-invoice .info-box { border: 1.5px solid #000; border-radius: 0; }
        .logo-invoice th { border-top: 2px solid #000; border-bottom: 2px solid #000; }
        .logo-invoice td { border-bottom: 1px solid #000; }
        .logo-invoice thead { display: table-header-group; }
        .logo-invoice tr, .logo-invoice .totals-box, .logo-invoice .footer-note, .logo-invoice .collection-note { break-inside: avoid; page-break-inside: avoid; }
        .logo-invoice .totals-row.grand { border: 2.5px solid #000; border-radius: 0; }
        .logo-invoice .footer-note { border-top: 1px solid #000; }

                </style>
            </head>
            <body class="logo-invoice">
                <div class="doc-header">
                    <div class="company-block with-logo">
                    <img class="brand-logo" src="${invoiceLogoUrl}" alt="${companySettings.retail_company_name}">
                    <div class="company-text">
                        <p>${companySettings.address}</p>
                        <p>Phone: ${companySettings.retail_phone} | ZAMRA: ${companySettings.retail_zamra_number}${companySettings.retail_tpin_number ? ` | TPIN: ${companySettings.retail_tpin_number}` : ''}</p>
                    </div>
                </div>
                <div class="doc-title header-title">${docLabel.toUpperCase()}${isQuotation ? ' <span class="quotation-badge">QUOTATION</span>' : ''}</div>
            </div>

                <div class="doc-title-row">
                    <div class="doc-title">
                        ${docLabel.toUpperCase()}
                        ${isQuotation ? '<span class="quotation-badge">QUOTATION</span>' : ''}
                    </div>
                </div>

                <div class="info-row">
                    <div class="info-box">
                        <div><strong>${docLabel} #:</strong> ${saleData.sale_id}</div>
                        <div><strong>Date:</strong> ${saleData.date}</div>
                        ${!isQuotation ? `<div><strong>Payment:</strong> ${saleData.payment.type}</div>` : ''}
                    </div>
                    <div class="bill-to">
                        <strong>CUSTOMER:</strong><br>
                        <strong>${saleData.customer.full_name || 'N/A'}</strong><br>
                        ${saleData.customer.phone ? `Phone: ${saleData.customer.phone}<br>` : ''}
                        ${saleData.customer.address || ''}<br>
                        ${saleData.customer.nhima_number ? `NHIMA #: ${saleData.customer.nhima_number}<br>` : ''}
                        ${saleData.customer.nrc ? `NRC: ${saleData.customer.nrc}` : ''}
                    </div>
                </div>

                <table>
                    <thead>
                        <tr>
                            <th>Item Name</th>
                            <th>Generic Name</th>
                            <th>Batch Number (Expiry Date)</th>
                            <th class="text-center">Pack Size</th>
                            <th class="text-center">Qty</th>
                            <th class="text-right">Rate</th>
                            <th class="text-right">Total</th>
                            <th class="text-center">Days Supply</th>
                            ${(saleData.client_sub_type === 'NHIMA' && !isQuotation) ? '<th class="text-center">Next Collection</th>' : ''}
                            <th>Dosage</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${saleData.items.map(item => `
                            <tr>
                                <td>${item.product_name}</td>
                                <td>${item.generic_name || '-'}</td>
                                <td>${cleanBatchDisplay(item.batch_number)}${item.expiry ? ` (${item.expiry})` : ''}</td>
                                <td class="text-center">${item.pack_size}</td>
                                <td class="text-center">${item.qty}</td>
                                <td class="text-right">K${item.rate.toFixed(2)}</td>
                                <td class="text-right">K${item.total.toFixed(2)}</td>
                                <td class="text-center">${item.days_supplied || 0}</td>
                                ${(saleData.client_sub_type === 'NHIMA' && !isQuotation) ? `<td class="text-center"><strong>${(() => { const d = nextCollectionForPrint(item, saleData); return d ? formatCollectionDate(d) : '-'; })()}</strong></td>` : ''}
                                <td>${String(item.how_to_take || 'As directed').split(' | ').join('<br>')}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>

                <div class="totals-box">
                    ${(saleData.payment && Number(saleData.payment.discount_amount) > 0) ? `
                    <div class="totals-row"><span>Items Total</span><span>K${(saleData.totals.grand_total + Number(saleData.payment.discount_amount)).toFixed(2)}</span></div>
                    <div class="totals-row"><span>Discount (${Number(saleData.payment.discount_percent || 0)}%)</span><span>-K${Number(saleData.payment.discount_amount).toFixed(2)}</span></div>` : ''}
                    <div class="totals-row"><span>Subtotal (Excl. Tax)</span><span>K${saleData.totals.subtotal.toFixed(2)}</span></div>
                    <div class="totals-row"><span>Total Tax</span><span>K${saleData.totals.tax.toFixed(2)}</span></div>
                    <div class="totals-row grand"><span>GRAND TOTAL</span><span>K${saleData.totals.grand_total.toFixed(2)}</span></div>
                </div>

                ${buildNextCollectionNoteHTML(saleData)}

                <div class="footer-note">
                    <!-- 🔥 CHANGED: Admin > Invoicing Settings > Retail Invoicing
                         has its own configurable "Footer Message" field
                         (retail_footer_message), printed on every retail
                         invoice AND quotation per that field's own helper
                         text -- this used to be ignored entirely in favor of
                         a hardcoded "Thank you for your business!" line. On
                         an invoice, the configured message now REPLACES that
                         hardcoded line (falling back to it if Admin hasn't
                         set one yet); on a quotation it's shown as an extra
                         line ahead of the mandatory quotation disclaimer,
                         which is unchanged. -->
                    ${isQuotation
                        ? `${companySettings.retail_footer_message ? `<p>${companySettings.retail_footer_message}</p>` : ''}<p>This is a quotation only and does not constitute a tax invoice.</p><p>Prices are valid at the time of issue and may change.</p>`
                        : `<p>${companySettings.retail_footer_message || 'Thank you for your business!'}</p><p>This is a computer-generated invoice.</p>`
                    }
                </div>
            </body>
            </html>
        `;
    }

    // 🔥 CHANGED: prints through a hidden, off-screen <iframe> instead of
    // window.open() -- window.open() was launching a full separate
    // browser window/tab for every print (visible in the screenshots as
    // its own "Invoice - ... - Microsoft Edge" window sitting on top of
    // POS, left open after printing until manually closed), which is
    // what made printing feel like it took two steps/two windows. The
    // OS/browser print dialog itself still has to appear -- no web page
    // can silently print without it -- but there's no separate browser
    // window to see, wait for, or close: the iframe is invisible, and
    // removes itself right after the print dialog is dismissed.
    function printHTMLViaHiddenFrame(html) {
        const existing = document.getElementById('posPrintFrame');
        if (existing) existing.remove();

        const frame = document.createElement('iframe');
        frame.id = 'posPrintFrame';
        frame.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0; visibility:hidden;';
        document.body.appendChild(frame);

        const cleanup = () => { const f = document.getElementById('posPrintFrame'); if (f) f.remove(); };
        // Safety-net removal in case the print dialog is dismissed in a
        // way that doesn't let the code below run its own cleanup (e.g.
        // the tab loses focus during a slow print job).
        const safetyTimer = setTimeout(cleanup, 60000);

        frame.onload = () => {
            try {
                frame.contentWindow.focus();
                frame.contentWindow.print();
            } catch (e) {
                console.error('Print failed:', e);
            }
            // print() blocks until the dialog is dismissed in most
            // browsers, so this runs right after -- but even where it
            // doesn't block, the browser has already snapshotted the
            // frame's content by the time print() was called, so a short
            // delay before removing it is safe either way.
            setTimeout(() => { clearTimeout(safetyTimer); cleanup(); }, 1000);
        };

        const doc = frame.contentDocument || frame.contentWindow.document;
        doc.open();
        doc.write(html);
        doc.close();
    }

    // 🔥 ADDED: backfill Generic Name for older sales -- mirrors
    // wholesale/index.js's enrichItemsForDeliveryNote(). A sale saved
    // before this A4 invoice change has items with no generic_name at all
    // (it's a brand-new field, captured straight from getSaleData() only
    // from now on), so reprinting an old invoice would otherwise show a
    // blank Generic Name column for every line. This looks the product up
    // live and fills it in; a no-op for any sale that already has it.
    async function enrichItemsForPrint(items) {
        const productIds = [...new Set((items || []).map(i => i.product_id).filter(Boolean))];
        if (productIds.length === 0) return items;

        try {
            const { data: products } = await supabaseClient
                .from('products').select('id, generic_name_id').in('id', productIds);
            const genericIds = [...new Set((products || []).map(p => p.generic_name_id).filter(Boolean))];
            let genericMap = {};
            if (genericIds.length > 0) {
                const { data: generics } = await supabaseClient
                    .from('generic_names').select('id, name').in('id', genericIds);
                (generics || []).forEach(g => { genericMap[g.id] = g.name; });
            }
            const genericByProduct = {};
            (products || []).forEach(p => { genericByProduct[p.id] = genericMap[p.generic_name_id] || ''; });

            return (items || []).map(item => ({
                ...item,
                generic_name: item.generic_name || genericByProduct[item.product_id] || ''
            }));
        } catch (e) {
            console.warn('Could not backfill generic names for print:', e);
            return items;
        }
    }

    async function printSale() {
        const saleData = window.currentPrintData || currentSaleData;
        if (!saleData) {
            alert('No sale data to print.');
            return;
        }
        // Only awaits the lookup when actually needed -- a brand-new sale
        // already has generic_name on every item from getSaleData(), so
        // the normal case skips this fetch entirely.
        if ((saleData.items || []).some(i => !i.generic_name)) {
            saleData.items = await enrichItemsForPrint(saleData.items);
        }
        printHTMLViaHiddenFrame(buildInvoiceHTML(saleData));
    }


    async function pdfSale() {
        // "Save as PDF" is just a destination choice inside the same OS
        // print dialog -- same hidden-iframe path as printSale(), no
        // separate window needed here either.
        const saleData = window.currentPrintData || currentSaleData;
        if (!saleData) {
            alert('No sale data to generate PDF.');
            return;
        }
        if ((saleData.items || []).some(i => !i.generic_name)) {
            saleData.items = await enrichItemsForPrint(saleData.items);
        }
        printHTMLViaHiddenFrame(buildInvoiceHTML(saleData));
    }

    // ============================================
    // LOAD SALE FOR EDIT
    // ============================================
    async function loadSaleForEdit(saleData) {
        try {
            console.log('Loading sale for edit:', saleData);

            // Wait for the product list BEFORE touching the form, so no
            // background load can finish later and undo what is filled in below.
            await ensureProductCatalog();

            if (saleData.client_sub_type) {
                // 🔥 FIX: "the whole invoice sometimes doesn't load" --
                // this used to rely entirely on finding a client-type
                // button whose data-type EXACTLY matches this sale's
                // stored client_sub_type, then clicking it to get the
                // NHIMA/Regular panel switch, active-button highlight and
                // Payment Type default as side effects of that click. If
                // no button matched (a blank/legacy/mismatched
                // client_sub_type on an older record), that click was a
                // silent no-op -- nothing threw, so no error ever showed,
                // but the visible panel, highlighted button and Payment
                // Type were left however they happened to already be from
                // whatever was on screen before Edit was clicked, while
                // every other field below still populated with this
                // sale's real data. That's exactly what "sometimes only
                // part of it loads" looks like: which invoice you'd just
                // clicked determined whether this quietly broke or not,
                // not anything random. Apply the same effects directly
                // here instead of depending on a button match at all.
                const clientType = saleData.client_sub_type === 'NHIMA' ? 'NHIMA' : 'REGULAR';
                currentClientType = clientType;

                clientBtns.forEach(b => {
                    const isActive = b.dataset.type === clientType;
                    b.style.background = isActive ? '#2563eb' : 'transparent';
                    b.style.color = isActive ? 'white' : '#475569';
                });

                if (clientType === 'NHIMA') {
                    if (nhimaFields) nhimaFields.style.display = 'block';
                    if (regularFields) regularFields.style.display = 'none';
                    if (paymentSelect) {
                        paymentSelect.value = 'Credit';
                        paymentSelect.disabled = true;
                    }
                    if (quoteBtn) quoteBtn.style.display = 'none';
                } else {
                    if (nhimaFields) nhimaFields.style.display = 'none';
                    if (regularFields) regularFields.style.display = 'block';
                    if (paymentSelect) paymentSelect.disabled = false;
                    if (quoteBtn) quoteBtn.style.display = '';
                }

                if (clientHistoryContainer) {
                    clientHistoryContainer.style.display = 'none';
                    historyVisible = false;
                    if (historyToggleIcon) historyToggleIcon.className = 'fa-solid fa-chevron-down';
                }
                if (historyBadge) historyBadge.style.display = 'none';
            }

            if (saleData.customer_data) {
                const customer = saleData.customer_data;

                if (saleData.client_sub_type === 'NHIMA') {
                    const nhimaSelectEl = document.getElementById('retailNhimaNumber');
                    if (nhimaSelectEl && customer.nhima_number) {
                        // 🔥 FIX: this is the actual "NHIMA number not
                        // loading" bug. loadNhimaDropdown() (called once,
                        // fired-and-forgotten, at page init -- see the
                        // Promise.all near the top of this file) populates
                        // this <select>'s <option>s from a background
                        // network request. Setting a <select>'s .value to
                        // something with no matching <option> is a SILENT
                        // no-op in every browser -- it doesn't throw, it
                        // just leaves the dropdown showing its placeholder
                        // -- which is exactly why every OTHER field below
                        // (name, NRC, phone, address, claim #) restored
                        // correctly while only this dropdown stayed blank:
                        // editing a sale soon after the page loads (before
                        // that background request finishes) or editing one
                        // whose NHIMA number was later removed from the
                        // nhima_members master list both hit this. Make
                        // sure the option exists -- inserting it on the fly
                        // if it's missing -- before selecting it, so this
                        // invoice's own saved NHIMA number always shows
                        // regardless of dropdown-load timing or whether the
                        // master list still has it.
                        const hasOption = Array.from(nhimaSelectEl.options).some(o => o.value === customer.nhima_number);
                        if (!hasOption) {
                            const opt = document.createElement('option');
                            opt.value = customer.nhima_number;
                            opt.textContent = customer.nhima_number;
                            nhimaSelectEl.appendChild(opt);
                        }
                        nhimaSelectEl.value = customer.nhima_number;
                        nhimaSelectEl.dispatchEvent(new Event('change'));
                    }
                    document.getElementById('retailCustomerName').value = customer.full_name || '';
                    document.getElementById('retailNrc').value = customer.nrc || '';
                    document.getElementById('retailPhoneNumber').value = customer.phone || '';
                    document.getElementById('retailAddress').value = customer.address || '';
                    // 🔥 FIX: loadSaleForEdit never restored the Claim Number
                    // field, so re-opening an NHIMA sale left it blank --
                    // forcing you to retype it, which then tripped the
                    // uniqueness check below (a "new" claim number that's
                    // actually just this same sale's own claim number,
                    // already in the database). Restore it from the saved
                    // customer_data, same as every other field here.
                    const claimNumberEl = document.getElementById('retailClaimNumber');
                    if (claimNumberEl) claimNumberEl.value = customer.claim_number || '';
                    // 🔥 ADDED: restore the Bypass Number the same way -- this
                    // is also how the real Claim Number gets filled in later:
                    // search for the sale, Edit, type the Claim Number NHIMA
                    // has now issued, Save (updates this same row).
                    const bypassNumberEl = document.getElementById('retailBypassNumber');
                    if (bypassNumberEl) bypassNumberEl.value = customer.bypass_number || '';
                    ensureNhimaAmountField();
                    const nhimaGrossEl = document.getElementById('retailNhimaGross');
                    if (nhimaGrossEl) nhimaGrossEl.value = (saleData.payment && saleData.payment.nhima_gross_amount != null) ? saleData.payment.nhima_gross_amount : '';
                } else {
                    const phoneSelectEl = document.getElementById('retailRegPhone');
                    if (phoneSelectEl && customer.phone) {
                        phoneSelectEl.value = customer.phone;
                        phoneSelectEl.dispatchEvent(new Event('change'));
                    }
                    document.getElementById('retailRegName').value = customer.full_name || '';
                    document.getElementById('retailRegAddress').value = customer.address || '';
                }
            }

            if (saleData.payment) {
                document.getElementById('retailPaymentType').value = saleData.payment.type || 'Cash';
                document.getElementById('retailPaymentNote').value = saleData.payment.note || '';

                const paymentTypeEl = document.getElementById('retailPaymentType');
                if (paymentTypeEl) {
                    paymentTypeEl.dispatchEvent(new Event('change'));
                }
            }

            if (saleData.sale_id) {
                document.getElementById('invoiceNumber').value = saleData.sale_id;
                const display = document.getElementById('saleIdDisplay');
                if (display) {
                    display.textContent = `Invoice #: ${saleData.sale_id}`;
                }
            }

            if (saleData.items && saleData.items.length > 0) {
                const rows = posTableBody.querySelectorAll('tr');
                rows.forEach((row, index) => {
                    if (index > 0) {
                        row.remove();
                    }
                });

                const firstRow = posTableBody.querySelector('tr:first-child');
                if (firstRow) {
                    const itemSelect = firstRow.querySelector('.retail-pos-item');
                    const batchSelect = firstRow.querySelector('.retail-pos-batch');
                    const packInput = firstRow.querySelector('.retail-pos-pack-size');
                    const expiryInput = firstRow.querySelector('.retail-pos-expiry');
                    const taxInput = firstRow.querySelector('.retail-pos-tax');
                    const rateInput = firstRow.querySelector('.retail-pos-rate');
                    const qtyInput = firstRow.querySelector('.retail-pos-qty');
                    const totalInput = firstRow.querySelector('.retail-pos-total');
                    const daysInput = firstRow.querySelector('.retail-pos-days');
                    const howToTakeInput = firstRow.querySelector('.retail-pos-how-to-take');
                    const searchInput = firstRow.querySelector('.retail-pos-item-search');
                    if (searchInput) searchInput.value = '';

                    if (itemSelect) itemSelect.value = '';
                    if (batchSelect) batchSelect.innerHTML = `<option value="">Select Batch</option>`;
                    if (packInput) packInput.value = '';
                    if (expiryInput) expiryInput.value = '';
                    if (taxInput) taxInput.value = '';
                    if (rateInput) rateInput.value = '';
                    if (qtyInput) qtyInput.value = '1';
                    if (totalInput) totalInput.value = '';
                    if (daysInput) daysInput.value = '0';
                    // 🔥 FIX: also clear the structured dose state stored on the row
            // (see the Dosage Instructions modal) -- otherwise reopening the
            // modal on this now-blank row would still show the previous
            // item's ticked times/food/note.
            if (howToTakeInput) {
                howToTakeInput.value = '';
                const doseStateRow = howToTakeInput.closest('tr');
                if (doseStateRow) delete doseStateRow.dataset.doseState;
            }
                }

                saleData.items.forEach((item, index) => {
                    if (index > 0) {
                        addPOSRow();
                    }
                });

                // 🔥 FIX: this used to try to set itemSelect.value and
                // dispatch a change event, hoping the dropdown's options
                // (loaded asynchronously by addPOSRow) would already be
                // populated by the time this ran -- confirmed this race
                // condition genuinely happens: the option often doesn't
                // exist yet, so the item silently stays unselected.
                //
                // Worse: it never set batchSelect.value to the actual
                // original batch at all -- it relied entirely on the
                // product-change handler's side effect, which
                // auto-selects whichever batch happens to be listed
                // first, then recalculates a rate from scratch. That's
                // not the batch or rate the sale actually used.
                //
                // Fixed the same way addAllItemsFromSale() already
                // solves this correctly: prefetch every product and
                // batch needed in two batch queries, then directly
                // inject the exact original product, batch, rate, and
                // pack size for each row -- no dependency on async
                // dropdown loads finishing in time, no substituted data.
                const allProductIds = [...new Set(saleData.items.map(item => item.product_id).filter(Boolean))];
                const allBatchIds = [...new Set(saleData.items.map(item => item.batch_id).filter(Boolean))];

                const { data: editProducts } = await supabaseClient
                    .from('products')
                    .select('id, product_name')
                    .in('id', allProductIds);
                const { data: editBatches, error: editBatchErr } = await supabaseClient
                    .from('batches')
                    .select('id, batch_number, expiry_date, total_qty')
                    .in('id', allBatchIds);
                if (editBatchErr) throw new Error('Could not load batch details: ' + editBatchErr.message);

                // A line saved with a batch that no longer exists (old merged /
                // renumbered batch) would make the later save fail with a foreign
                // key error. Re-point such a line at the live batch with the same
                // product + batch number; if there is none, say so now.
                const editBatchList = [...(editBatches || [])];
                const foundBatchIds = new Set(editBatchList.map(b => b.id));
                const staleItems = saleData.items.filter(it => it.batch_id && !foundBatchIds.has(it.batch_id));
                if (staleItems.length) {
                    const { data: sameProductBatches } = await supabaseClient
                        .from('batches')
                        .select('id, product_id, batch_number, expiry_date, total_qty')
                        .in('product_id', [...new Set(staleItems.map(it => it.product_id).filter(Boolean))]);
                    staleItems.forEach(it => {
                        const live = (sameProductBatches || []).find(b => b.product_id === it.product_id && b.batch_number === it.batch_number);
                        if (live) {
                            it.batch_id = live.id;
                            editBatchList.push(live);
                        }
                    });
                }

                const editProductMap = {};
                (editProducts || []).forEach(p => editProductMap[p.id] = p);
                const editBatchMap = {};
                editBatchList.forEach(b => editBatchMap[b.id] = b);

                const editRows = posTableBody.querySelectorAll('tr');

                saleData.items.forEach((item, index) => {
                    const targetRow = editRows[index];
                    if (!targetRow) return;

                    const itemSelect = targetRow.querySelector('.retail-pos-item');
                    const batchSelect = targetRow.querySelector('.retail-pos-batch');
                    const packInput = targetRow.querySelector('.retail-pos-pack-size');
                    const taxInput = targetRow.querySelector('.retail-pos-tax');
                    const rateInput = targetRow.querySelector('.retail-pos-rate');
                    const qtyInput = targetRow.querySelector('.retail-pos-qty');
                    const totalInput = targetRow.querySelector('.retail-pos-total');
                    const daysInput = targetRow.querySelector('.retail-pos-days');
                    const howToTakeInput = targetRow.querySelector('.retail-pos-how-to-take');

                    if (itemSelect && item.product_id) {
                        let opt = Array.from(itemSelect.options).find(o => o.value === item.product_id);
                        if (!opt) {
                            const newOpt = document.createElement('option');
                            newOpt.value = item.product_id;
                            newOpt.textContent = editProductMap[item.product_id]?.product_name || item.product_name || 'Unknown item';
                            itemSelect.appendChild(newOpt);
                        }
                        itemSelect.value = item.product_id;
                        // 🔥 ADDED: sets .value directly without dispatching
                        // 'change' (batch/rate are restored explicitly below
                        // from the sale's own saved data), so the search
                        // box's sync-on-change never fires here -- keep it
                        // in sync by hand, same as addAllItemsFromSale() above.
                        const searchInputEl = targetRow.querySelector('.retail-pos-item-search');
                        if (searchInputEl) searchInputEl.value = itemSelect.options[itemSelect.selectedIndex]?.text || '';
                    }

                    if (batchSelect && item.batch_id) {
                        const batchInfo = editBatchMap[item.batch_id];
                        const expiry = batchInfo ? new Date(batchInfo.expiry_date).toLocaleDateString() : '';
                        // 🔥 FIX: "not enough stock" on a line you aren't even
                        // touching. This used to show TODAY's live total_qty
                        // as the available stock -- but that live figure
                        // already has THIS SAME invoice's own original
                        // quantity deducted from it (deducted back when it
                        // was first saved -- see the totalQtyToDeduct math in
                        // saveTransaction()). So editing an old invoice whose
                        // stock has since been sold elsewhere always failed
                        // the qty > availableQty check in getSaleData(), even
                        // when you changed nothing about that line: e.g. 30
                        // Paracetamol sold on 1 September (fine at the time)
                        // now reads as "0 available" the moment today's
                        // stock runs out, because the 30 this invoice already
                        // holds was never added back. Add this line's own
                        // original committed quantity (converted to the same
                        // base-unit terms as total_qty, via its pack size --
                        // same conversion saveTransaction() itself uses) back
                        // on top of the live figure, so validation reflects
                        // what's truly available once this invoice's own
                        // hold is accounted for. Reducing the quantity can
                        // only ever free up more stock, never need more, so
                        // this can never let a real over-sell through.
                        const originalPackSize = item.pack_size === 'EACH' ? 1 : (parseInt(item.pack_size) || 1);
                        const originalUnitsHeld = (parseInt(item.qty) || 0) * originalPackSize;
                        const liveUnits = batchInfo?.total_qty ?? item.available_qty ?? item.qty ?? 0;
                        const effectiveAvailable = liveUnits + originalUnitsHeld;
                        batchSelect.innerHTML = `<option value="${item.batch_id}"
                            data-cost="${item.cost_per_unit || 0}"
                            data-qty="${effectiveAvailable}"
                            data-batch-number="${item.batch_number || batchInfo?.batch_number || ''}"
                            data-expiry="${expiry}"
                            data-expiry-iso="${batchInfo?.expiry_date || ''}">
                            ${item.batch_number || batchInfo?.batch_number || 'Unknown batch'} ${expiry ? `(Exp: ${expiry})` : ''}
                        </option>`;
                        batchSelect.value = item.batch_id;
                    }

                    // Set the exact original values directly -- not
                    // recalculated from a freshly-selected batch.
                    if (packInput) packInput.value = item.pack_size || 'EACH';
                    const editExpiryInput = targetRow.querySelector('.retail-pos-expiry');
                    if (editExpiryInput) {
                        const editBatchInfo = item.batch_id ? editBatchMap[item.batch_id] : null;
                        editExpiryInput.value = editBatchInfo ? new Date(editBatchInfo.expiry_date).toLocaleDateString() : '';
                    }
                    if (taxInput) taxInput.value = item.tax_rate || 0;
                    if (rateInput) rateInput.value = (item.rate || 0).toFixed(2);
                    if (qtyInput) qtyInput.value = item.qty || 1;
                    if (totalInput) totalInput.value = (item.total || 0).toFixed(2);
                    if (daysInput) daysInput.value = item.days_supplied || 0;
                    if (howToTakeInput) howToTakeInput.value = item.how_to_take || '';
                });

                updateTotals();

                // Verify what is actually on screen against the invoice, so a
                // partial load is never silent.
                const verifyRows = Array.from(posTableBody.querySelectorAll('tr'));
                const notLoaded = [];
                saleData.items.forEach((item, index) => {
                    const row = verifyRows[index];
                    const sel = row && row.querySelector('.retail-pos-item');
                    if (!row || !sel || sel.value !== item.product_id) notLoaded.push(item.product_name || ('line ' + (index + 1)));
                });
                if (verifyRows.length !== saleData.items.length || notLoaded.length) {
                    console.error('Edit load mismatch', { expected: saleData.items.length, rows: verifyRows.length, notLoaded });
                    // Leave nothing half-loaded that could be saved by mistake.
                    editingSaleDbId = null;
                    resetPOSTable();
                    updateTotals();
                    alert('This invoice did not load completely (' + (notLoaded.length ? notLoaded.join(', ') : 'wrong number of lines') + '). Nothing was changed. Please search it and press Edit again.');
                    return false;
                }
            }

            // 🔥 FIX: set this AFTER the client-type button click above --
            // that click fires generateNextSaleId(), which clears this same
            // flag as a side effect (see generateNextSaleId()'s comment).
            // Setting it here, once the rest of the form is already
            // populated, is what makes Save actually update this invoice
            // instead of inserting a duplicate.
            editingSaleDbId = saleData.db_id || null;

            // 🔥 CHANGED: was a blocking alert() the user had to click OK
            // on before anything else could happen -- since this fires
            // AFTER the async fetch/populate work above but BEFORE the
            // Search modal actually gets hidden (see the caller in
            // renderSearchResults(): `await loadSaleByIdForEdit(...)` then
            // `retailSearchModal.style.display = 'none'`), that alert was
            // exactly what made Edit feel like "click, wait, a popup
            // appears, click OK, THEN the invoice finally shows" instead
            // of one smooth action. A toast says the same thing without
            // blocking anything or needing a click to dismiss.
            showToast('Sale loaded for editing -- make changes and save.', 'success');
            return true;

        } catch (error) {
            console.error('Error loading sale for edit:', error);
            // A failed load must never leave a half-filled form that Save could write.
            try { editingSaleDbId = null; resetPOSTable(); updateTotals(); } catch (_) {}
            alert('Error loading sale: ' + error.message);
            return false;
        }
    }

    // ============================================
    // SHOW VIEW ITEMS MODAL
    // ============================================
    function showViewItemsModal(saleData) {
        const modalEl = document.getElementById('retailViewItemsModal');
        const content = document.getElementById('retailViewItemsContent');
        const title = document.getElementById('retailViewModalTitle');

        if (!modalEl || !content) return;

        title.innerHTML = `<i class="fa-solid fa-list" style="color: #2563eb;"></i> Invoice - ${saleData.sale_id}`;

        let html = `
            <div style="margin-bottom: 20px; padding: 15px; background: #f8fafc; border-radius: 6px; border: 1px solid #e2e8f0;">
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                    <div><strong>Invoice #:</strong> ${saleData.sale_id}</div>
                    <div><strong>Date:</strong> ${saleData.date}</div>
                    <div><strong>Customer:</strong> ${saleData.customer.full_name || 'N/A'}</div>
                    <div><strong>Phone:</strong> ${saleData.customer.phone || 'N/A'}</div>
                    <div><strong>Type:</strong> ${saleData.client_type} (${saleData.client_sub_type || 'N/A'})</div>
                    <div><strong>Payment:</strong> ${saleData.payment.type}</div>
                    ${saleData.customer.nhima_number ? `<div><strong>NHIMA #:</strong> ${saleData.customer.nhima_number}</div>` : ''}
                    ${saleData.customer.nrc ? `<div><strong>NRC:</strong> ${saleData.customer.nrc}</div>` : ''}
                    <div><strong>Status:</strong> <span style="color: #10b981; font-weight: 600;">${saleData.status}</span></div>
                </div>
            </div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                <thead style="background: #f1f5f9;">
                    <tr>
                        <th style="padding: 10px; text-align: left; border-bottom: 2px solid #e2e8f0;">#</th>
                        <th style="padding: 10px; text-align: left; border-bottom: 2px solid #e2e8f0;">Item</th>
                        <th style="padding: 10px; text-align: left; border-bottom: 2px solid #e2e8f0;">Batch</th>
                        <th style="padding: 10px; text-align: center; border-bottom: 2px solid #e2e8f0;">Pack</th>
                        <th style="padding: 10px; text-align: right; border-bottom: 2px solid #e2e8f0;">Tax %</th>
                        <th style="padding: 10px; text-align: right; border-bottom: 2px solid #e2e8f0;">Rate</th>
                        <th style="padding: 10px; text-align: right; border-bottom: 2px solid #e2e8f0;">Qty</th>
                        <th style="padding: 10px; text-align: right; border-bottom: 2px solid #e2e8f0;">Total</th>
                        <th style="padding: 10px; text-align: center; border-bottom: 2px solid #e2e8f0;">Days</th>
                    </tr>
                </thead>
                <tbody>
        `;

        saleData.items.forEach((item, index) => {
            html += `
                <tr style="border-bottom: 1px solid #e2e8f0;">
                    <td style="padding: 10px;">${index + 1}</td>
                    <td style="padding: 10px;">${item.product_name}</td>
                    <td style="padding: 10px;">${item.batch_number}</td>
                    <td style="padding: 10px; text-align: center;">${item.pack_size}</td>
                    <td style="padding: 10px; text-align: right;">${item.tax_rate}%</td>
                    <td style="padding: 10px; text-align: right;">K${item.rate.toFixed(2)}</td>
                    <td style="padding: 10px; text-align: right;">${item.qty}</td>
                    <td style="padding: 10px; text-align: right;">K${item.total.toFixed(2)}</td>
                    <td style="padding: 10px; text-align: center;">${item.days_supplied || 0}</td>
                </tr>
            `;
        });

        html += `
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: 600;">
                    <tr>
                        <td colspan="7" style="padding: 10px; text-align: right;">Subtotal (Excl. Tax):</td>
                        <td style="padding: 10px; text-align: right;">K${saleData.totals.subtotal.toFixed(2)}</td>
                        <td></td>
                    </tr>
                    <tr>
                        <td colspan="7" style="padding: 10px; text-align: right;">Total Tax:</td>
                        <td style="padding: 10px; text-align: right;">K${saleData.totals.tax.toFixed(2)}</td>
                        <td></td>
                    </tr>
                    <tr style="font-size: 1.1rem; color: #0f172a;">
                        <td colspan="7" style="padding: 10px; text-align: right;">Grand Total:</td>
                        <td style="padding: 10px; text-align: right;">K${saleData.totals.grand_total.toFixed(2)}</td>
                        <td></td>
                    </tr>
                </tfoot>
            </table>
        `;

        content.innerHTML = html;
        modalEl.style.display = 'flex';
        window.currentPrintData = saleData;
    }

    // ============================================
    // MODAL CLOSE HANDLERS
    // ============================================
    if (closeBtn) closeBtn.addEventListener('click', () => { modal.style.display = 'none'; });
    if (cancelBtn) cancelBtn.addEventListener('click', () => { modal.style.display = 'none'; });
    if (modal) modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.style.display = 'none';
    });

    const retailCloseViewBtn = document.getElementById('retailCloseViewBtn');
    const retailCloseViewModalBtn = document.getElementById('retailCloseViewModalBtn');
    if (retailCloseViewBtn) retailCloseViewBtn.addEventListener('click', () => { viewModal.style.display = 'none'; });
    if (retailCloseViewModalBtn) retailCloseViewModalBtn.addEventListener('click', () => { viewModal.style.display = 'none'; });
    if (viewModal) viewModal.addEventListener('click', (e) => {
        if (e.target === viewModal) viewModal.style.display = 'none';
    });

    if (retailPrintModal) retailPrintModal.addEventListener('click', (e) => {
        if (e.target === retailPrintModal) retailPrintModal.style.display = 'none';
    });

    if (viewAllHistoryBtn) {
        viewAllHistoryBtn.addEventListener('click', function () {
            if (window.openHistoryModal) {
                const filterType = currentClientType === 'NHIMA' ? 'NHIMA' : currentClientType;
                window.openHistoryModal(filterType);
            } else {
                alert('History modal not available');
            }
        });
    }

    // ============================================
    // PRINT & PDF BUTTONS IN VIEW MODAL
    // ============================================
    const retailPrintViewBtn = document.getElementById('retailPrintViewBtn');
    const retailPdfViewBtn = document.getElementById('retailPdfViewBtn');
    if (retailPrintViewBtn) retailPrintViewBtn.addEventListener('click', printSale);
    if (retailPdfViewBtn) retailPdfViewBtn.addEventListener('click', pdfSale);

    // ============================================
    // CLEAR/RESET
    // ============================================
    if (clearBtn) {
        clearBtn.addEventListener('click', function () {
            if (confirm('Are you sure you want to reset the entire sale?')) {
                resetCustomerFields();
                resetPOSTable();
                const nhimaBtn = document.querySelector('.retail-client-btn[data-type="NHIMA"]');
                if (nhimaBtn) nhimaBtn.click();
                currentSaleData = null;
                window.currentPrintData = null;
                generateNextSaleId();
                updateDateTime();
            }
        });
    }

    // ============================================
    // SAVE & QUOTATION BUTTONS
    // ============================================
    // 🔥 CHANGED: a real sale now gets the prefix configured for the
    // CURRENT client sub-type (NHIMA/Regular/Online/Staff -- Admin >
    // Invoicing Settings > Retail Invoicing), instead of always the one
    // flat invoice_prefix. Quotations are unaffected -- see
    // getRetailPrefix()'s comment for why they keep the single
    // quotation_prefix.
    if (saveBtn) saveBtn.addEventListener('click', () => saveTransaction('COMPLETED', getRetailPrefix(currentClientType)));
    if (quoteBtn) quoteBtn.addEventListener('click', () => saveTransaction('QUOTATION', companySettings.quotation_prefix));

    // ============================================
    // 🔥 ADDED: SEARCH BUTTON & MODAL WIRING
    // ============================================
    const searchSalesBtn = document.getElementById('searchSalesBtn');
    const retailSearchModal = document.getElementById('retailSearchModal');
    const retailCloseSearchModalBtn = document.getElementById('retailCloseSearchModalBtn');
    const retailSearchInput = document.getElementById('retailSearchInput');
    const retailSearchGoBtn = document.getElementById('retailSearchGoBtn');
    const retailPendingClaimOnlyCheckbox = document.getElementById('retailPendingClaimOnlyCheckbox');

    if (searchSalesBtn && retailSearchModal) {
        searchSalesBtn.addEventListener('click', () => {
            retailSearchModal.style.display = 'flex';
            if (retailSearchInput) {
                retailSearchInput.value = '';
                retailSearchInput.focus();
            }
            if (retailPendingClaimOnlyCheckbox) retailPendingClaimOnlyCheckbox.checked = false;
            // Show the most recent 20 immediately, before any typing.
            searchSalesRecords('');
        });
    }

    // 🔥 ADDED: re-run the search the instant the "still needing a Claim
    // Number" filter is toggled, using whatever text (if any) is already
    // in the search box.
    if (retailPendingClaimOnlyCheckbox) {
        retailPendingClaimOnlyCheckbox.addEventListener('change', () => {
            searchSalesRecords(retailSearchInput?.value || '');
        });
    }

    if (retailCloseSearchModalBtn && retailSearchModal) {
        retailCloseSearchModalBtn.addEventListener('click', () => {
            retailSearchModal.style.display = 'none';
        });
    }

    if (retailSearchGoBtn) {
        retailSearchGoBtn.addEventListener('click', () => {
            searchSalesRecords(retailSearchInput?.value || '');
        });
    }

    if (retailSearchInput) {
        retailSearchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                searchSalesRecords(retailSearchInput.value || '');
            }
        });
    }

    // ============================================
    // KEYBOARD SHORTCUTS
    // ============================================
    // 🔥 FIX: this is the important one. `document` persists across the POS
    // screen being re-opened in an SPA, so attaching this on every init would
    // stack N copies of this listener after N visits — press Ctrl+S once and
    // saveTransaction() would fire N times, meaning the SAME sale gets saved
    // N times (duplicate invoices, stock deducted N times, etc.). It also
    // used to close over `saveBtn`/`quoteBtn`/`clearBtn` from whichever init
    // ran first, which become dead references to removed DOM nodes after a
    // re-render — so the shortcut would silently do nothing on repeat visits
    // even without the stacking problem. Fixed by only ever attaching this
    // once, and looking the buttons up live (by id) at the moment the key is
    // pressed rather than trusting a closure captured at init time.
    if (!window.__retailPosDocListenersAttached) {
        document.addEventListener('keydown', function (e) {
            if (e.ctrlKey && e.key === 's') {
                e.preventDefault();
                document.getElementById('saveTransactionBtn')?.click();
            }
            if (e.ctrlKey && e.key === 'q') {
                e.preventDefault();
                // 🔥 FIX: the Quotation button is hidden for NHIMA (see the
                // client-type switch below), but a hidden button still
                // fires its click handler when clicked programmatically --
                // without this guard, Ctrl+Q was a silent back door around
                // "NHIMA never quotes."
                const qBtn = document.getElementById('makeQuotationBtn');
                if (qBtn && qBtn.style.display !== 'none') qBtn.click();
            }
            if (e.ctrlKey && e.key === 'r') {
                e.preventDefault();
                document.getElementById('clearSaleBtn')?.click();
            }
            // 🔥 REMOVED (by request): the F3 "add a new empty item row"
            // shortcut. It fired from anywhere on the page (document-level
            // keydown), which meant it could go off while the cashier was
            // mid-typing somewhere else and F3 is also the browser's own
            // "Find" shortcut in some browsers/OSes -- preventDefault()
            // here didn't reliably stop that everywhere, so it could open
            // the browser's Find bar at the same time it added a row. Row
            // creation is now driven purely by the item grid itself (see
            // the '.retail-pos-batch' change handler and the qty 'input'
            // handler below) instead of a separate global key handler.
        });

        // Mark all document-level (page-wide, persistent) listeners as
        // attached — this must be the LAST thing set so every block above
        // that checks this flag still runs during this very first init call.
        window.__retailPosDocListenersAttached = true;
    }

    // ============================================
    // 🔥 ADDED: STOCK TAKE, reused from Inventory > Stock Management,
    // wired directly into this page's own script (adapted from that
    // page's index.js, supplied as a reference). The modal markup
    // (#stockTakeModal, #productsContainer, #stockTakeForm, etc.) already
    // lives in retail/index.html with the exact same element ids Stock
    // Management uses -- the button was already showing, it just had
    // nothing listening for its clicks, which is why it looked "empty".
    // Only the "New Stock Take" creation flow is ported here -- the
    // history list, CSV upload, and details modal aren't part of this
    // page's HTML, so those pieces of the reference script are left out;
    // POS only needs the ability to record one adjustment on the spot.
    // Same tables (stock_counts / stock_count_batches / batches) and the
    // same accounting entries (Inventory / Inventory Adjustments /
    // Inventory Adjustment Gain) as the real Stock Management page.
    // ============================================
    (function initStockTakeFromPOS() {
        const takeModal = document.getElementById('stockTakeModal');
        const openBtn = document.getElementById('newStockTakeBtn');
        const closeBtn = document.getElementById('closeStockTakeBtn');
        const cancelBtn = document.getElementById('cancelStockTakeBtn');
        const addProductBtn = document.getElementById('addProductToTake');
        const stockForm = document.getElementById('stockTakeForm');
        // This page's HTML doesn't have the modal (older deploy) -- nothing to wire up.
        if (!takeModal || !openBtn) return;

        let stockTakeAccountCache = {};

        async function loadStockTakeAccountCodes() {
            try {
                const { data: accounts, error } = await supabaseClient
                    .from('chart_of_accounts')
                    .select('code, name')
                    .in('name', ['Inventory', 'Inventory Adjustments', 'Inventory Adjustment Gain', 'Opening Balance Equity']);
                if (error) throw error;

                stockTakeAccountCache = {};
                (accounts || []).forEach(acc => {
                    const key = acc.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
                    stockTakeAccountCache[key] = acc.code;
                });

                if (!stockTakeAccountCache.inventory) stockTakeAccountCache.inventory = '1400';
                if (!stockTakeAccountCache.inventory_adjustments) stockTakeAccountCache.inventory_adjustments = '5100';
                if (!stockTakeAccountCache.inventory_adjustment_gain) stockTakeAccountCache.inventory_adjustment_gain = '4900';
                if (!stockTakeAccountCache.opening_balance_equity) stockTakeAccountCache.opening_balance_equity = '3000';
            } catch (e) {
                console.error('Error loading stock take account codes:', e);
                stockTakeAccountCache = {
                    inventory: '1400',
                    inventory_adjustments: '5100',
                    inventory_adjustment_gain: '4900',
                    opening_balance_equity: '3000'
                };
            }
        }

        async function ensureStockTakeAccountsExist() {
            const checks = [
                { code: stockTakeAccountCache.inventory || '1400', name: 'Inventory', type: 'Asset', normal_balance: 'Debit' },
                { code: stockTakeAccountCache.inventory_adjustments || '5100', name: 'Inventory Adjustments', type: 'Expense', normal_balance: 'Debit' },
                { code: stockTakeAccountCache.inventory_adjustment_gain || '4900', name: 'Inventory Adjustment Gain', type: 'Income', normal_balance: 'Credit' },
                { code: stockTakeAccountCache.opening_balance_equity || '3000', name: 'Opening Balance Equity', type: 'Equity', normal_balance: 'Credit' }
            ];
            for (const acc of checks) {
                const { count } = await supabaseClient
                    .from('chart_of_accounts')
                    .select('*', { count: 'exact', head: true })
                    .eq('code', acc.code);
                if (!count) {
                    await supabaseClient.from('chart_of_accounts').insert([{
                        code: acc.code, name: acc.name, type: acc.type, normal_balance: acc.normal_balance
                    }]);
                }
            }
            await loadStockTakeAccountCodes();
        }

        async function loadStockTakeProductDropdown(select) {
            if (!select) return;
            try {
                const { data: products, error } = await supabaseClient
                    .from('products')
                    .select('id, product_name, sku')
                    .order('product_name', { ascending: true });
                if (error) throw error;
                // 🔥 FIX (perf): same `innerHTML +=` pattern flagged
                // elsewhere in this file (see loadNhimaDropdown()'s
                // comment for the full explanation) -- builds the full
                // ~500-product options string once instead of appending
                // one option at a time.
                const optionsHtml = (products || []).map(p => `<option value="${p.id}">${p.product_name} (${p.sku || 'N/A'})</option>`).join('');
                select.innerHTML = `<option value="">Select Product</option>` + optionsHtml;
            } catch (e) {
                console.error('Error loading products for stock take:', e);
                select.innerHTML = `<option value="">Select Product</option>`;
            }
        }

        function addStockTakeBatchRow(container, batchId, batchNumber, expiryDate, systemTotal, costPrice) {
            if (!container) return;
            const row = document.createElement('div');
            row.className = 'batch-count-row';
            row.style.cssText = `display: grid; grid-template-columns: 1.5fr 1fr 1fr 1fr; gap: 10px; margin-bottom: 10px; align-items: center; padding: 10px; background: white; border-radius: 6px; border: 1px solid #e2e8f0;`;
            row.innerHTML = `
                <input type="hidden" class="batch-id" value="${batchId}">
                <input type="hidden" class="cost-price" value="${costPrice || 0}">
                <div>
                    <label style="font-size: 0.75rem; color: #475569; font-weight: 600;">Batch #</label>
                    <input type="text" class="batch-number" value="${batchNumber}" readonly style="width: 100%; padding: 8px; border: 1px solid #e2e8f0; border-radius: 4px; background: #f1f5f9; color: #64748b;">
                </div>
                <div>
                    <label style="font-size: 0.75rem; color: #475569; font-weight: 600;">Expiry</label>
                    <input type="text" class="batch-expiry" value="${expiryDate ? new Date(expiryDate).toLocaleDateString() : 'N/A'}" readonly style="width: 100%; padding: 8px; border: 1px solid #e2e8f0; border-radius: 4px; background: #f1f5f9; color: #64748b;">
                </div>
                <div>
                    <label style="font-size: 0.75rem; color: #475569; font-weight: 600;">System Total</label>
                    <input type="number" class="sys-total" value="${systemTotal}" readonly style="width: 100%; padding: 8px; border: 1px solid #e2e8f0; border-radius: 4px; background: #f1f5f9; color: #64748b;">
                </div>
                <div>
                    <label style="font-size: 0.75rem; color: #475569; font-weight: 600;">Counted Total *</label>
                    <input type="number" class="count-total" value="${systemTotal}" required min="0" style="width: 100%; padding: 8px; border: 1px solid #e2e8f0; border-radius: 4px; background: white;">
                </div>
            `;
            container.appendChild(row);
        }

        async function loadStockTakeBatchRows(productId, container) {
            if (!container) return;
            container.innerHTML = '<p style="color: #94a3b8; text-align: center;">Loading batches...</p>';
            try {
                const { data: batches, error } = await supabaseClient
                    .from('batches')
                    .select('id, batch_number, expiry_date, total_qty, cost_price')
                    .eq('product_id', productId);
                if (error) throw error;

                const activeBatches = (batches || []).filter(b => (b.total_qty || 0) > 0);
                if (activeBatches.length === 0) {
                    container.innerHTML = '<p style="color: #94a3b8; text-align: center;">No active batches found for this product.</p>';
                    return;
                }
                container.innerHTML = '';
                activeBatches.forEach(b => addStockTakeBatchRow(container, b.id, b.batch_number, b.expiry_date, b.total_qty, b.cost_price));
            } catch (e) {
                console.error('Error loading batches for stock take:', e);
                container.innerHTML = `<p style="color: #dc2626; text-align: center;">Error: ${e.message}</p>`;
            }
        }

        async function stockTakeAddProduct() {
            const container = document.getElementById('productsContainer');
            if (!container) return;
            const productIndex = container.children.length;

            const block = document.createElement('div');
            block.className = 'product-take-block';
            block.style.cssText = `border: 1px solid #e2e8f0; border-radius: 8px; padding: 15px; margin-bottom: 15px; background: #f8fafc;`;
            block.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                    <h4 style="margin: 0; color: #0f172a;">Product #${productIndex + 1}</h4>
                    ${productIndex > 0 ? `<button type="button" class="remove-product-block" style="background: none; border: none; color: #ef4444; cursor: pointer;"><i class="fa-regular fa-trash-can"></i></button>` : ''}
                </div>
                <div style="margin-bottom: 10px;">
                    <label style="display: block; font-weight: 500; color: #475569; margin-bottom: 5px;">Select Product *</label>
                    <select class="take-product" required style="width: 100%; padding: 10px; border: 1px solid #e2e8f0; border-radius: 6px; background: white;">
                        <option value="">Select Product</option>
                    </select>
                </div>
                <div id="stockTakeBatchRows-${productIndex}" class="batch-rows-container">
                    <p style="color: #94a3b8; text-align: center; padding: 10px;">Select a product to load batches</p>
                </div>
            `;
            container.appendChild(block);

            const select = block.querySelector('.take-product');
            await loadStockTakeProductDropdown(select);

            const removeBtn = block.querySelector('.remove-product-block');
            if (removeBtn) removeBtn.addEventListener('click', () => block.remove());

            select.addEventListener('change', async (e) => {
                const productId = e.target.value;
                const batchContainer = block.querySelector('.batch-rows-container');
                if (productId) {
                    await loadStockTakeBatchRows(productId, batchContainer);
                } else {
                    batchContainer.innerHTML = `<p style="color: #94a3b8; text-align: center; padding: 10px;">Select a product to load batches</p>`;
                }
            });
        }

        async function createStockTakeAdjustmentJournalEntry(takeId, totalAmountVariance) {
            const inventoryAccount = stockTakeAccountCache.inventory || '1400';
            const adjustmentAccount = stockTakeAccountCache.inventory_adjustments || '5100';
            const gainAccount = stockTakeAccountCache.inventory_adjustment_gain || '4900';

            const journal = {
                entry_date: new Date().toISOString().split('T')[0],
                reference: `STOCK-${takeId.slice(0, 8).toUpperCase()}`,
                description: `Stock take adjustment (from Retail POS)`,
                journal_number: `STK-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
                status: 'Posted',
                created_at: new Date().toISOString()
            };

            const { data: journalData, error: jError } = await supabaseClient
                .from('journal_entries')
                .insert([journal])
                .select();
            if (jError) throw jError;
            const journalId = journalData[0].id;

            const lines = [];
            if (totalAmountVariance > 0) {
                lines.push({ journal_entry_id: journalId, account_code: inventoryAccount, description: `Inventory increase from stock take`, debit: Math.abs(totalAmountVariance), credit: 0 });
                lines.push({ journal_entry_id: journalId, account_code: gainAccount, description: `Stock take adjustment gain`, debit: 0, credit: Math.abs(totalAmountVariance) });
            } else {
                lines.push({ journal_entry_id: journalId, account_code: inventoryAccount, description: `Inventory decrease from stock take`, debit: 0, credit: Math.abs(totalAmountVariance) });
                lines.push({ journal_entry_id: journalId, account_code: adjustmentAccount, description: `Stock take adjustment (decrease)`, debit: Math.abs(totalAmountVariance), credit: 0 });
            }

            const { error: lineError } = await supabaseClient.from('journal_lines').insert(lines);
            if (lineError) throw lineError;
            return journalId;
        }

        function closeStockTakeModal() {
            takeModal.style.display = 'none';
            if (stockForm) stockForm.reset();
            const container = document.getElementById('productsContainer');
            if (container) container.innerHTML = '';
        }

        async function submitStockTakeForm() {
            const submitBtn = document.getElementById('saveStockTakeBtn');
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Saving...`;
            }

            const productBlocks = document.querySelectorAll('#productsContainer .product-take-block');
            if (productBlocks.length === 0) {
                alert('Please add at least one product.');
                if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Save Stock Take`; }
                return;
            }

            const allCounts = [];
            let totalQtyVariance = 0;
            let totalAmountVariance = 0;

            productBlocks.forEach(block => {
                const productSelect = block.querySelector('.take-product');
                const productId = productSelect?.value;
                if (!productId) return;
                const batchRows = block.querySelectorAll('.batch-count-row');
                batchRows.forEach(row => {
                    const batchId = row.querySelector('.batch-id')?.value;
                    const batchNumber = row.querySelector('.batch-number')?.value;
                    const costPrice = parseFloat(row.querySelector('.cost-price')?.value) || 0;
                    const sysTotal = parseInt(row.querySelector('.sys-total')?.value) || 0;
                    const countTotal = parseInt(row.querySelector('.count-total')?.value) || 0;
                    const variance = countTotal - sysTotal;

                    totalQtyVariance += variance;
                    totalAmountVariance += variance * costPrice;

                    allCounts.push({ productId, batchId: batchId || null, batchNumber, costPrice, sysTotal, countTotal, variance });
                });
            });

            if (allCounts.length === 0) {
                alert('No batches found to count.');
                if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Save Stock Take`; }
                return;
            }

            try {
                await ensureStockTakeAccountsExist();

                const { data: takeRecord, error: takeError } = await supabaseClient
                    .from('stock_counts')
                    .insert([{ date: new Date().toISOString().split('T')[0], total_qty_variance: totalQtyVariance, total_amount_variance: totalAmountVariance }])
                    .select();
                if (takeError) throw takeError;
                const takeId = takeRecord[0].id;

                const batchCounts = allCounts.map(c => ({
                    stock_count_id: takeId, product_id: c.productId, batch_id: c.batchId || null,
                    batch_number: c.batchNumber, system_qty: c.sysTotal, physical_qty: c.countTotal, variance: c.variance
                }));
                const { error: batchError } = await supabaseClient.from('stock_count_batches').insert(batchCounts);
                if (batchError) throw batchError;

                for (const c of allCounts) {
                    if (c.batchId) {
                        const { error: updateError } = await supabaseClient.from('batches').update({ total_qty: c.countTotal }).eq('id', c.batchId);
                        if (updateError) throw updateError;
                    } else {
                        const { error: insertError } = await supabaseClient.from('batches').insert([{
                            product_id: c.productId, batch_number: c.batchNumber,
                            expiry_date: new Date().toISOString().split('T')[0], cost_price: c.costPrice, total_qty: c.countTotal
                        }]);
                        if (insertError) throw insertError;
                    }
                }

                if (totalAmountVariance !== 0) {
                    await createStockTakeAdjustmentJournalEntry(takeId, totalAmountVariance);
                }

                showToast('Stock take saved successfully! Stock levels and accounts updated.', 'success');
                closeStockTakeModal();
            } catch (e) {
                console.error('Error saving stock take:', e);
                showToast('Error saving stock take: ' + e.message, 'error');
            } finally {
                if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Save Stock Take`; }
            }
        }

        function openStockTakeModal() {
            takeModal.style.display = 'flex';
            const container = document.getElementById('productsContainer');
            if (container) container.innerHTML = '';
            stockTakeAddProduct();
        }

        openBtn.addEventListener('click', openStockTakeModal);
        if (closeBtn) closeBtn.addEventListener('click', closeStockTakeModal);
        if (cancelBtn) cancelBtn.addEventListener('click', closeStockTakeModal);
        takeModal.addEventListener('click', (e) => { if (e.target === takeModal) closeStockTakeModal(); });
        if (addProductBtn) addProductBtn.addEventListener('click', stockTakeAddProduct);
        if (stockForm) stockForm.addEventListener('submit', async (e) => { e.preventDefault(); await submitStockTakeForm(); });

        loadStockTakeAccountCodes();
    })();

    // ============================================
    // EXPOSE GLOBALLY
    // ============================================
    window.saveTransaction = saveTransaction;
    window.getSaleData = getSaleData;
    window.printSale = printSale;
    window.loadSaleForEdit = loadSaleForEdit;
    window.showViewItemsModal = showViewItemsModal;
    window.addPOSRow = addPOSRow;
    window.updateTotals = updateTotals;
    window.resetPOSTable = resetPOSTable;
    window.resetCustomerFields = resetCustomerFields;
    window.generateNextSaleId = generateNextSaleId;
    window.updateDateTime = updateDateTime;
    window.quickFillItem = quickFillItem;
    window.addAllItemsFromSale = addAllItemsFromSale;
    window.createSaleAccountingEntries = createSaleAccountingEntries;
    window.getAccountCodesFromChartOfAccounts = getAccountCodesFromChartOfAccounts;
    window.createSaleAccountingEntriesFallback = createSaleAccountingEntriesFallback;
    window.ensureCustomerExists = ensureCustomerExists;
    window.syncNhimaMemberToCustomers = syncNhimaMemberToCustomers;
    window.ensureChartOfAccounts = ensureChartOfAccounts;

    console.log("✅ Retail POS global functions exposed");

    // ============================================
    // INITIAL SETUP
    // ============================================
    const defaultBtn = document.querySelector('.retail-client-btn.active');
    if (defaultBtn) {
        defaultBtn.click();
    } else {
        const nhimaBtn = document.querySelector('.retail-client-btn[data-type="NHIMA"]');
        if (nhimaBtn) nhimaBtn.click();
    }

    // 🔥 REMOVED: this used to unconditionally call addPOSRow() here on
    // top of the single row defaultBtn.click() -> resetPOSTable() already
    // leaves in place -- so the item table actually started with TWO
    // blank rows, not one. Only the static first row (already in the
    // HTML, and already re-populated with product options by
    // loadProductDropdowns() above) should be there at page open now;
    // picking a batch for it opens the next row automatically (see the
    // '.retail-pos-batch' change handler above).
    ensureChartOfAccounts().catch(e => console.warn("ensureChartOfAccounts failed:", e));
    syncNhimaMemberToCustomers().catch(e => console.warn("syncNhimaMemberToCustomers failed:", e));

    console.log("✅ Retail POS initialized successfully!");
    console.log("Current Client Type:", currentClientType);
    console.log("✅ Accounting integration enabled with auto-create accounts");
    console.log("✅ NHIMA always uses Accounts Receivable (Credit)");
    console.log("✅ NHIMA sales stored as 'Pending' until settled via NHIMA CSV upload");
    console.log("✅ Regular/Online/Staff use Cash or Credit based on payment type");
    console.log("✅ Stock validation enabled - only batches with qty > 0 shown");
    console.log("✅ Customer existence ensurer added - permanent fix for FK constraint");

    // ============================================
    // 🔥 REMOVED: qty stepper (+/-) buttons for the item table. Cashiers
    // never used them -- qty is always typed directly -- so the buttons
    // and their click handler were removed; the HTML qty cell is now just
    // the plain .retail-pos-qty input (see index.html), still wired by the
    // 'input' listener further up exactly as before.
    // ============================================


    // ============================================
    // 🔥 ADDED: QUICK SALE (WALK-IN) -- collapsed "+" POS grid on the Retail POS page
    // ============================================
    // A stripped-down Regular Retail sale with no patient details. It saves
    // the SAME shape as Retail POS's "Walk-in" button (client_type RETAIL,
    // client_sub_type REGULAR, customer_id null, customer_data.walk_in
    // true) so everything downstream -- the server-side accounting trigger
    // (post_retail_sale_accounting), stock deduction, the Dispensing queue
    // and invoice reprint -- treats it like any other regular retail sale.
    //
    // Pricing is the identical Regular Retail formula from retail/index.js's
    // updateRowRate(): pack cost (batch cost_price x pack size) marked up by
    // the exponential curve in company_settings. Quantity is in PACKS
    // (pack size = products.conversion_rate), stock comes off the
    // earliest-expiry batch first, spilling into the next batch if one
    // isn't enough (each batch part priced from its own cost).
    //
    // Discount: header-level only. sales.grand_total (what the till
    // collects and what the accounting trigger books) is AFTER discount;
    // the line items keep their full list rate/total. The discount itself
    // is recorded in sales.payment.discount_percent / discount_amount.
    // Bundle/kit products are not offered here (use Retail POS for those).
    // Retail POS's own showToast(message, type) is used for notifications;
    // everything below calls showToastSimple(message[, type]) -- warnings by default.
    function showToastSimple(message, type) { showToast(message, type || 'warning'); }

    // Prints a saved Quick Sale with Retail POS's own A4 invoice
    // (buildInvoiceHTML / printHTMLViaHiddenFrame), same as a normal sale.
    async function printQuickSaleInvoice(sale) {
        const saleData = {
            sale_id: sale.sale_id,
            is_quotation: false,
            customer: sale.customer_data || {},
            items: sale.items || [],
            payment: sale.payment || { type: 'Cash', note: '' },
            totals: {
                subtotal: Number(sale.subtotal) || 0,
                tax: Number(sale.tax) || 0,
                grand_total: Number(sale.grand_total) || 0
            },
            date: new Date(sale.created_at).toLocaleString()
        };
        if ((saleData.items || []).some(i => !i.generic_name)) {
            saleData.items = await enrichItemsForPrint(saleData.items);
        }
        printHTMLViaHiddenFrame(buildInvoiceHTML(saleData));
    }

    function initQuickSale() {
        const card = document.getElementById('retailQsCard');
        if (!card) return;

        // Same gate as the Sales shortcut: roles that can't open the
        // Transaction module can't sell from here either.
        try {
            if (typeof ROLE_ACCESS !== 'undefined' && window.currentUserRole) {
                const allowed = ROLE_ACCESS[window.currentUserRole];
                if (Array.isArray(allowed) && !allowed.includes('transaction')) return;
            }
        } catch (e) { /* undetermined -> show */ }
        card.style.display = '';

        const toggleBtn = document.getElementById('retailQsToggleBtn');
        const body = document.getElementById('retailQsBody');
        const rowsEl = document.getElementById('retailQsRows');
        const discInput = document.getElementById('retailQsDiscPct');
        const saveBtn = document.getElementById('retailQsSaveBtn');
        const savePrintBtn = document.getElementById('retailQsSavePrintBtn');
        const clearBtn = document.getElementById('retailQsClearBtn');

        let catalog = null;          // [{id, product_name, conversion_rate, tax_percent, total_stock}]
        let catalogLoading = null;
        let saving = false;

        const money = n => 'K' + (Number(n) || 0).toFixed(2);
        const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
        const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        // Same exponential curve as retail/index.js
        const cs = {
            max: Number(companySettings.retail_regular_markup_max_percent) || 60,
            min: Number(companySettings.retail_regular_markup_min_percent) || 30,
            costMin: Number(companySettings.markup_cost_min) || 1,
            costMax: Number(companySettings.markup_cost_max) || 600
        };
        function markupPercent(cost) {
            if (!(cs.costMax > cs.costMin) || cs.max <= 0 || cs.min <= 0) return cs.max;
            const c = Math.min(Math.max(cost, cs.costMin), cs.costMax);
            const t = (c - cs.costMin) / (cs.costMax - cs.costMin);
            return cs.max * Math.pow(cs.min / cs.max, t);
        }
        function packRate(batch, pack) {
            const costPerPack = (Number(batch.cost_price) || 0) * pack;
            return roundRegularPackPrice(round2(costPerPack * (1 + markupPercent(costPerPack) / 100)), costPerPack);
        }

        async function ensureCatalog() {
            if (catalog) return catalog;
            if (!catalogLoading) {
                catalogLoading = (async () => {
                    const all = [];
                    for (let from = 0; ; from += 1000) {
                        const { data, error } = await supabaseClient
                            .from('products')
                            .select('id, product_name, generic_name_id, conversion_rate, tax_percent, total_stock, is_bundle')
                            .order('product_name', { ascending: true })
                            .range(from, from + 999);
                        if (error) throw error;
                        all.push(...(data || []));
                        if (!data || data.length < 1000) break;
                    }
                    // Generic names, so an item can be found by either name.
                    const genericMap = {};
                    for (let from = 0; ; from += 1000) {
                        const { data: gens, error: gerr } = await supabaseClient
                            .from('generic_names')
                            .select('id, name')
                            .range(from, from + 999);
                        if (gerr) { console.warn('Quick sale: could not load generic names', gerr); break; }
                        (gens || []).forEach(g => { genericMap[g.id] = g.name; });
                        if (!gens || gens.length < 1000) break;
                    }
                    catalog = all.filter(p => !p.is_bundle).map(p => ({
                        ...p,
                        generic_name: genericMap[p.generic_name_id] || ''
                    }));
                    return catalog;
                })().catch(err => { catalogLoading = null; throw err; });
            }
            return catalogLoading;
        }

        async function fetchBatches(productId) {
            const { data, error } = await supabaseClient
                .from('batches')
                .select('id, batch_number, expiry_date, total_qty, cost_price')
                .eq('product_id', productId)
                .gt('total_qty', 0)
                .order('expiry_date', { ascending: true });
            if (error) throw error;
            return data || [];
        }

        // Splits `packs` across batches, earliest expiry first, whole packs only.
        function allocate(batches, pack, packs) {
            const parts = [];
            let remaining = packs;
            for (const b of batches) {
                if (remaining <= 0) break;
                const avail = Math.floor((Number(b.total_qty) || 0) / pack);
                if (avail <= 0) continue;
                const take = Math.min(avail, remaining);
                parts.push({ batch: b, packs: take, rate: packRate(b, pack) });
                remaining -= take;
            }
            return { parts, short: remaining };
        }
        function maxPacks(batches, pack) {
            return batches.reduce((s, b) => s + Math.floor((Number(b.total_qty) || 0) / pack), 0);
        }

        // ---------- rows ----------
        function newRow() {
            const tr = document.createElement('tr');
            tr._d = { product: null, batches: [], parts: [], short: 0, gross: 0 };
            tr.innerHTML = `
                <td style="position:relative;">
                    <input type="text" class="qs-in qs-item" placeholder="Type item name..." autocomplete="off">
                    <div class="qs-suggest"></div>
                </td>
                <td class="qs-pack" style="color:#475569;">--</td>
                <td class="num qs-rate" style="color:#475569;">--</td>
                <td><input type="number" class="qs-in qs-qty" min="1" step="1" inputmode="numeric" disabled></td>
                <td class="num"><div class="qs-total-cell" tabindex="0">0.00</div></td>
                <td><button type="button" class="qs-del" title="Remove row">&times;</button></td>`;
            wireRow(tr);
            return tr;
        }

        function addRow(focus) {
            const tr = newRow();
            rowsEl.appendChild(tr);
            if (focus) tr.querySelector('.qs-item').focus();
            return tr;
        }

        function lastRow() { return rowsEl.lastElementChild; }
        function rowIsFilled(tr) { return !!(tr._d.product && tr._d.parts.length && !tr._d.short); }

        function renderRow(tr) {
            const d = tr._d;
            const qtyEl = tr.querySelector('.qs-qty');
            const rateEl = tr.querySelector('.qs-rate');
            const packEl = tr.querySelector('.qs-pack');
            const totalEl = tr.querySelector('.qs-total-cell');
            if (!d.product) {
                packEl.textContent = '--'; rateEl.textContent = '--'; totalEl.textContent = '0.00';
                qtyEl.disabled = true; qtyEl.value = ''; qtyEl.classList.remove('bad');
                return;
            }
            const pack = Number(d.product.conversion_rate) || 1;
            packEl.textContent = pack + 's';
            const first = d.batches[0];
            rateEl.textContent = first ? Number(packRate(first, pack)).toFixed(2) : '--';
            rateEl.title = d.parts.length > 1 ? `Spans ${d.parts.length} batches (each priced from its own cost)` : '';
            totalEl.textContent = Number(d.gross).toFixed(2);
            qtyEl.classList.toggle('bad', d.short > 0);
            qtyEl.title = d.short > 0 ? `Only ${maxPacks(d.batches, pack)} pack(s) in stock` : '';
        }

        function recalcRow(tr) {
            const d = tr._d;
            if (!d.product) { d.parts = []; d.short = 0; d.gross = 0; return renderRow(tr); }
            const pack = Number(d.product.conversion_rate) || 1;
            const qty = parseInt(tr.querySelector('.qs-qty').value, 10) || 0;
            if (qty <= 0) { d.parts = []; d.short = 0; d.gross = 0; }
            else {
                const a = allocate(d.batches, pack, qty);
                d.parts = a.parts; d.short = a.short;
                d.gross = round2(a.parts.reduce((s, p) => s + p.packs * p.rate, 0));
            }
            renderRow(tr);
        }

        // Totals computed from the rows' current state (also used at save).
        function computeTotals(rows) {
            const pct = Math.min(Math.max(parseFloat(discInput.value) || 0, 0), 100);
            let grossAll = 0, grossTax = 0;
            rows.forEach(tr => {
                const d = tr._d;
                if (!d.product || !d.gross) return;
                const t = Number(d.product.tax_percent) || 0;
                grossAll += d.gross;
                if (t > 0) grossTax += d.gross * (t / (100 + t));
            });
            grossAll = round2(grossAll);
            grossTax = round2(grossTax);
            const discount = round2(grossAll * pct / 100);
            const grand = round2(grossAll - discount);
            // Stored split (after discount): tax scales with the discount.
            const taxNet = round2(grossTax * (1 - pct / 100));
            return { pct, grossAll, grossTax, subtotalGross: round2(grossAll - grossTax), discount, grand, taxNet, subtotalNet: round2(grand - taxNet) };
        }

        function refreshTotals() {
            const t = computeTotals([...rowsEl.children]);
            document.getElementById('retailQsSubtotal').textContent = money(t.subtotalGross);
            document.getElementById('retailQsTax').textContent = money(t.grossTax);
            document.getElementById('retailQsDiscAmt').textContent = '-' + money(t.discount);
            document.getElementById('retailQsGrand').textContent = money(t.grand);
            return t;
        }

        async function pickProduct(tr, product) {
            const d = tr._d;
            const itemEl = tr.querySelector('.qs-item');
            try {
                const batches = await fetchBatches(product.id);
                if (!batches.length) {
                    showToastSimple(`${product.product_name}: no stock available.`);
                    return;
                }
                const pack = Number(product.conversion_rate) || 1;
                if (!maxPacks(batches, pack)) {
                    showToastSimple(`${product.product_name}: less than one full pack (${pack}) in stock -- use Retail POS for loose units.`);
                    return;
                }
                d.product = product; d.batches = batches;
                itemEl.value = product.product_name;
                const qtyEl = tr.querySelector('.qs-qty');
                qtyEl.disabled = false;
                qtyEl.value = '1';
                recalcRow(tr);
                refreshTotals();
                qtyEl.focus(); qtyEl.select();
            } catch (err) {
                console.error('Quick sale: could not load batches', err);
                showToastSimple('Could not load stock for that item. Please try again.');
            }
        }

        function clearRowProduct(tr) {
            tr._d = { product: null, batches: [], parts: [], short: 0, gross: 0 };
            recalcRow(tr);
            refreshTotals();
        }

        function wireRow(tr) {
            const itemEl = tr.querySelector('.qs-item');
            const sg = tr.querySelector('.qs-suggest');
            const qtyEl = tr.querySelector('.qs-qty');
            const totalEl = tr.querySelector('.qs-total-cell');
            let matches = [];
            let active = -1;

            const hide = () => { sg.style.display = 'none'; active = -1; };
            const paintActive = () => [...sg.children].forEach((c, i) => c.classList.toggle('active', i === active));

            async function showMatches() {
                const q = itemEl.value.trim().toLowerCase();
                if (!q) { hide(); return; }
                let cat;
                try { cat = await ensureCatalog(); } catch (e) { showToastSimple('Could not load the item list.'); return; }
                const tokens = q.split(/\s+/).filter(Boolean);
                matches = cat.filter(p => {
                    const hay = ((p.product_name || '') + ' ' + (p.generic_name || '')).toLowerCase();
                    return tokens.every(t => hay.includes(t));
                }).sort((a, b) => {
                    const ai = (a.total_stock > 0 ? 0 : 1), bi = (b.total_stock > 0 ? 0 : 1);
                    if (ai !== bi) return ai - bi;
                    const rank = p => (p.product_name.toLowerCase().startsWith(q) ? 0 : (p.generic_name || '').toLowerCase().startsWith(q) ? 1 : 2);
                    const r = rank(a) - rank(b);
                    return r !== 0 ? r : a.product_name.localeCompare(b.product_name);
                }).slice(0, 15);
                if (!matches.length) { sg.innerHTML = '<div class="qs-sg" style="color:#94a3b8; cursor:default;">No matching item</div>'; sg.style.display = 'block'; active = -1; return; }
                sg.innerHTML = matches.map((p, i) =>
                    `<div class="qs-sg" data-i="${i}"><span><span style="font-weight:600; color:#0f172a;">${esc(p.product_name)}</span>${p.generic_name ? `<br><small style="color:#64748b;">${esc(p.generic_name)}</small>` : ''}</span><small style="${p.total_stock > 0 ? '' : 'color:#dc2626;'}">${p.total_stock > 0 ? p.total_stock + ' in stock' : 'out of stock'}</small></div>`).join('');
                sg.style.display = 'block';
                active = 0; paintActive();
            }

            itemEl.addEventListener('input', () => {
                if (tr._d.product) clearRowProduct(tr);
                showMatches();
            });
            const scrollActive = () => { const el = sg.children[active]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); };
            const listOpen = () => sg.style.display === 'block' && matches.length > 0;
            itemEl.addEventListener('keydown', e => {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (!listOpen()) { showMatches(); return; }
                    active = (active + 1) % matches.length; paintActive(); scrollActive();
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (!listOpen()) return;
                    active = (active - 1 + matches.length) % matches.length; paintActive(); scrollActive();
                } else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                    // Enter or Tab takes the highlighted item and jumps to Qty.
                    if (listOpen() && matches[active]) { e.preventDefault(); const p = matches[active]; hide(); pickProduct(tr, p); }
                } else if (e.key === 'Escape') { hide(); }
            });
            itemEl.addEventListener('focus', () => { if (itemEl.value.trim() && !tr._d.product) showMatches(); });
            itemEl.addEventListener('blur', () => setTimeout(hide, 150));
            sg.addEventListener('mousemove', e => {
                const el = e.target.closest('.qs-sg[data-i]');
                if (el) { const i = parseInt(el.dataset.i, 10); if (i !== active) { active = i; paintActive(); } }
            });
            sg.addEventListener('mousedown', e => {
                const el = e.target.closest('.qs-sg[data-i]');
                if (!el) return;
                e.preventDefault();
                const p = matches[parseInt(el.dataset.i, 10)];
                hide();
                if (p) pickProduct(tr, p);
            });

            qtyEl.addEventListener('input', () => { recalcRow(tr); refreshTotals(); });
            qtyEl.addEventListener('keydown', e => {
                if (e.key === 'Enter') { e.preventDefault(); totalEl.focus(); }
            });

            // Arriving at Total (Tab/Enter from Qty) starts the next row.
            totalEl.addEventListener('focus', () => {
                if (tr === lastRow() && rowIsFilled(tr)) addRow(true);
                else if (tr === lastRow() && tr._d.short > 0) { qtyEl.focus(); }
            });

            tr.querySelector('.qs-del').addEventListener('click', () => {
                if (rowsEl.children.length <= 1) { resetAll(); return; }
                tr.remove();
                refreshTotals();
            });
        }

        function resetAll() {
            rowsEl.innerHTML = '';
            addRow(false);
            discInput.value = '0';
            document.getElementById('retailQsNote').value = '';
            document.getElementById('retailQsPayType').value = 'Cash';
            refreshTotals();
        }

        function setOpen(open) {
            body.style.display = open ? 'block' : 'none';
            toggleBtn.classList.toggle('open', open);
            toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            toggleBtn.title = open ? 'Close quick sale' : 'Open quick sale';
            if (open) {
                if (!rowsEl.children.length) addRow(false);
                ensureCatalog().catch(() => showToastSimple('Could not load the item list.'));
                const first = rowsEl.querySelector('.qs-item');
                if (first) first.focus();
            }
        }
        toggleBtn.addEventListener('click', () => setOpen(body.style.display === 'none'));
        discInput.addEventListener('input', refreshTotals);
        clearBtn.addEventListener('click', resetAll);

        // ---------- save ----------
        async function deductStock(qtyByBatch) {
            for (const [batchId, units] of qtyByBatch.entries()) {
                let done = false;
                for (let attempt = 0; attempt < 4 && !done; attempt++) {
                    const { data: cur, error: readErr } = await supabaseClient.from('batches').select('total_qty').eq('id', batchId).maybeSingle();
                    if (readErr || !cur) throw new Error('Could not read stock to deduct: ' + (readErr?.message || 'batch missing'));
                    const { data: upd, error: updErr } = await supabaseClient.from('batches')
                        .update({ total_qty: cur.total_qty - units })
                        .eq('id', batchId).eq('total_qty', cur.total_qty).select('id');
                    if (updErr) throw new Error('Stock deduction failed: ' + updErr.message);
                    if (upd && upd.length) done = true;
                }
                if (!done) throw new Error('Stock changed while saving (another sale?). Please try again.');
            }
        }

        async function save(andPrint) {
            if (saving) return;
            saving = true;
            [saveBtn, savePrintBtn, clearBtn].forEach(b => b.disabled = true);
            const origSave = saveBtn.innerHTML, origPrint = savePrintBtn.innerHTML;
            (andPrint ? savePrintBtn : saveBtn).innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
            try {
                const rows = [...rowsEl.children].filter(tr => tr._d.product && (parseInt(tr.querySelector('.qs-qty').value, 10) || 0) > 0);
                if (!rows.length) { showToastSimple('Add at least one item.'); return; }

                // Re-read live stock for every item so a stale screen can't oversell.
                const shownGrand = computeTotals(rows).grand;
                for (const tr of rows) {
                    tr._d.batches = await fetchBatches(tr._d.product.id);
                    recalcRow(tr);
                }
                const bad = rows.find(tr => tr._d.short > 0 || !tr._d.parts.length);
                if (bad) {
                    refreshTotals();
                    alert(`Not enough stock for ${bad._d.product.product_name}. Only ${maxPacks(bad._d.batches, Number(bad._d.product.conversion_rate) || 1)} pack(s) available. Please reduce the quantity.`);
                    return;
                }
                const t = computeTotals(rows);
                refreshTotals();
                if (Math.abs(t.grand - shownGrand) > 0.005) {
                    alert('Prices or stock changed since you entered these items. The totals have been refreshed -- please check them and press Save again.');
                    return;
                }
                if (t.grand <= 0) { showToastSimple('Total is zero -- nothing to save.'); return; }

                const payType = document.getElementById('retailQsPayType').value || 'Cash';
                const payNote = document.getElementById('retailQsNote').value.trim();
                const prefix = companySettings.retail_prefix_regular || companySettings.invoice_prefix || 'GRI';

                const items = [];
                const qtyByBatch = new Map();
                for (const tr of rows) {
                    const p = tr._d.product;
                    const pack = Number(p.conversion_rate) || 1;
                    for (const part of tr._d.parts) {
                        items.push({
                            product_id: p.id,
                            product_name: p.product_name,
                            generic_name: p.generic_name || '',
                            batch_id: part.batch.id,
                            batch_number: part.batch.batch_number,
                            expiry: part.batch.expiry_date ? new Date(part.batch.expiry_date).toLocaleDateString() : '',
                            qty: part.packs,
                            rate: part.rate,
                            pack_size: pack + 's',
                            tax_rate: Number(p.tax_percent) || 0,
                            total: round2(part.packs * part.rate),
                            days_supplied: 0,
                            how_to_take: '',
                            cost_per_unit: Number(part.batch.cost_price) || 0,
                            available_qty: part.batch.total_qty
                        });
                        qtyByBatch.set(part.batch.id, (qtyByBatch.get(part.batch.id) || 0) + part.packs * pack);
                    }
                }

                const makeId = () => `${prefix}-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`;
                const nowIso = new Date().toISOString();
                const record = {
                    sale_id: makeId(),
                    type: 'COMPLETED',
                    prefix: prefix,
                    client_type: 'RETAIL',
                    client_sub_type: 'REGULAR',
                    customer_data: { type: 'REGULAR', walk_in: true, quick_sale: true, full_name: 'Walk-in Customer' },
                    customer_id: null,
                    claim_number: null,
                    bypass_number: null,
                    items: items,
                    payment: { type: payType, note: payNote, discount_percent: t.pct, discount_amount: t.discount },
                    subtotal: t.subtotalNet,
                    tax: t.taxNet,
                    grand_total: t.grand,
                    status: 'COMPLETED',
                    is_quotation: false,
                    created_at: nowIso,
                    updated_at: nowIso
                };

                let ins = await withAuthRetry(() => supabaseClient.from('sales').insert([record]).select());
                if (ins.error && (ins.error.code === '23505' || /duplicate key/i.test(ins.error.message || ''))) {
                    record.sale_id = makeId();
                    ins = await withAuthRetry(() => supabaseClient.from('sales').insert([record]).select());
                }
                if (ins.error || !ins.data || !ins.data.length) {
                    alert('❌ Error saving sale:\n' + (ins.error?.message || 'no row returned'));
                    return;
                }
                const saved = ins.data[0];

                const saleItems = items.map(i => ({
                    sale_id: saved.id,
                    product_id: i.product_id,
                    batch_id: i.batch_id,
                    quantity: i.qty,
                    unit_price: i.rate,
                    pack_size: i.pack_size,
                    tax_rate: i.tax_rate,
                    total: i.total,
                    days_supplied: 0,
                    cost_per_unit: i.cost_per_unit
                }));
                const itemRes = await withAuthRetry(() => supabaseClient.from('sale_items').insert(saleItems));
                if (itemRes.error) {
                    await supabaseClient.from('sales').delete().eq('id', saved.id);
                    alert('❌ Failed to save sale items. Sale cancelled.\n' + itemRes.error.message);
                    return;
                }

                try {
                    await deductStock(qtyByBatch);
                } catch (stockErr) {
                    console.error('Quick sale stock error:', stockErr);
                    alert(`⚠️ Sale ${saved.sale_id} was saved but stock could NOT be fully deducted:\n${stockErr.message}\n\nPlease tell an admin so stock can be corrected.`);
                }

                try {
                    const { data: posted } = await supabaseClient.rpc('sale_accounting_entry_exists', { p_sale_id: saved.sale_id });
                    if (posted === false) {
                        alert(`⚠️ Sale ${saved.sale_id} saved and stock deducted, but its accounting entries were NOT found. Please tell an admin/accountant.`);
                    }
                } catch (accErr) { console.warn('Could not verify accounting entry:', accErr); }

                showToastSimple(`Sale ${saved.sale_id} saved -- ${money(t.grand)}.`, 'success');
                if (andPrint) {
                    try { await printQuickSaleInvoice(saved); } catch (pe) { console.error('Quick sale print failed:', pe); }
                }
                resetAll();
                rowsEl.querySelector('.qs-item')?.focus();
            } catch (err) {
                console.error('Quick sale error:', err);
                alert('❌ Error saving sale:\n' + (err.message || err));
            } finally {
                saving = false;
                [saveBtn, savePrintBtn, clearBtn].forEach(b => b.disabled = false);
                saveBtn.innerHTML = origSave; savePrintBtn.innerHTML = origPrint;
            }
        }
        saveBtn.addEventListener('click', () => save(false));
        savePrintBtn.addEventListener('click', () => save(true));

        resetAll();
    }



    // 🔥 ADDED: start the Quick Sale (+) card -- isolated so a problem there
    // can never stop the main POS from initialising.
    try { initQuickSale(); } catch (qsErr) { console.error('Quick Sale failed to initialise:', qsErr); }

})();
// ============================================
// 🔥 ADDED: QUEUE MODULE BRIDGE (patient token queue -> POS -> dispensing)
// ============================================
// Deliberately a SEPARATE, isolated IIFE appended after the whole POS
// script above -- it doesn't touch or wrap any of that code, so it can
// never change POS's own behaviour even if something here fails.
//
// When a cashier presses "Open in POS" on the persistent queue bar
// (assets/js/shared-queue-bar.js, visible app-wide once logged in), it
// stashes the ticket being served in sessionStorage under
// 'activeQueueTicket' and navigates here. This block:
//   1. reads that ticket and pre-selects the matching NHIMA/Regular
//      customer in the form above (same buttons/selects a person would
//      click by hand), and shows a small banner confirming which
//      patient is being served (with a manual "Send to Dispensing Now"
//      button, for cases like a quotation-only save that don't go
//      through the popup below at all),
//   2. on a completed sale, the invoice now just prints automatically
//      (no more "would you like to print?" popup -- see the save
//      handler above) and, right after, this shows a "Send to
//      Dispatch" popup instead: confirming, it advances the ticket to
//      Dispensing AND immediately calls the next waiting patient for
//      this same billing counter -- same effect as pressing "Call Next
//      Patient" on the queue bar, but without ever leaving POS. The
//      next patient's details are pre-filled into the (already reset)
//      form the same way as step 1, ready to bill straight away.
//   3. keeps the always-visible top bar (and the Dashboard's own
//      dispatch card, for Dispatch logins) in sync via the same
//      sessionStorage keys the bar itself uses, plus the
//      'queueServingChanged' event it already listens for.
//
// 🔥 ADDED: a manual "Call Next Patient" button, in the NHIMA panel
// itself, for a cashier who's already sitting on this page and wants
// to pull the next waiting billing ticket right now -- not just
// automatically after finishing a sale. Without this, the ONLY way to
// call a patient into POS was the top bar's "Call Next Patient" ->
// "Open in POS" round trip, which only actually hands the ticket to
// this page on a fresh navigation -- it does nothing if you're already
// sitting here (this file never listens for the bar's own
// 'queueServingChanged' broadcasts, only sends them). The button reuses
// the exact same callNextForThisCounter() the auto-call-next flow
// already uses below, just without a "ticket just sent" prefix on the
// toast. See the wiring right after callNextForThisCounter()'s
// definition.
// ============================================
(function initQueueBridge() {
    try {
        if (typeof supabaseClient === 'undefined') return;

        const workspaceContent = document.getElementById('workspace-content');
        if (!workspaceContent) return;

        function pollForOptionAndSelect(selectId, value, attemptsLeft) {
            if (!value) return;
            const select = document.getElementById(selectId);
            if (select) {
                const opt = Array.from(select.options).find(o => o.value === value);
                if (opt) {
                    select.value = value;
                    select.dispatchEvent(new Event('change'));
                    return;
                }
            }
            if (attemptsLeft <= 0) {
                // 🔥 FIX: THE BUG -- "next patient loads but their details
                // never fill in" until the page is refreshed. This
                // dropdown's option list (retailNhimaNumber / retailRegPhone)
                // is loaded once from the database at page load. It goes
                // stale the moment a NEW patient is registered elsewhere
                // (CRM) later in the same shift -- their NHIMA number/phone
                // simply isn't in this list yet, so polling for a matching
                // <option> here was never going to find one no matter how
                // many times it retried, and silently gave up after 4.5s
                // with the select still empty. Since .value never matched a
                // real <option>, it never fired 'change' -- so nothing
                // downstream (name/NRC/phone/address/history) ever loaded.
                // A page refresh "fixed" it only because that reloads this
                // dropdown fresh from the database, picking up the new
                // registration. Instead of depending on a reload that may
                // never come, synthesize the missing <option> directly from
                // the ticket's own data -- already known to be valid, since
                // it came from a real queue_tickets row -- and select it the
                // same way a real option would be.
                if (select) {
                    const stillMissing = !Array.from(select.options).some(o => o.value === value);
                    if (stillMissing) {
                        const opt = document.createElement('option');
                        opt.value = value;
                        opt.textContent = value;
                        select.appendChild(opt);
                    }
                    select.value = value;
                    select.dispatchEvent(new Event('change'));
                }
                return;
            }
            setTimeout(() => pollForOptionAndSelect(selectId, value, attemptsLeft - 1), 300);
        }

        function showQueueToast(message, muted) {
            const toast = document.createElement('div');
            toast.style.cssText = `position:fixed; top:20px; right:20px; padding:14px 22px; border-radius:8px; color:white; font-weight:500; z-index:9999; box-shadow:0 4px 12px rgba(0,0,0,0.15); background:${muted ? '#475569' : '#2563eb'}; max-width:360px;`;
            toast.textContent = message;
            document.body.appendChild(toast);
            setTimeout(() => toast.remove(), 4500);
        }

        // The ticket currently being handled in THIS pos session -- null
        // once it's been sent to dispensing or dismissed, and reassigned
        // (not re-declared) whenever "Send to Dispatch" auto-calls the
        // next patient in.
        let ticket = null;

        // 🔥 FIX: THE BUG -- "Send to Dispatch + Call Next" popup never
        // showing after saving a sale, even though the "Serving Token #N
        // ... Saving the sale sends them to Dispensing and calls the next
        // patient automatically" banner was right there promising it
        // would. This hook used to be assigned ONLY inside the "INIT"
        // block further down, which is gated behind
        // `sessionStorage.getItem('activeQueueTicket')` being ALREADY set
        // at the exact moment this page first loads -- i.e. only true if
        // you arrived here via "Open in POS" from the queue bar with a
        // ticket already in hand. The NORMAL day-to-day flow is the
        // opposite: sit on this POS page, then click the in-page "Call
        // Next Patient" button (see initManualCallNextButton() below),
        // which calls hydrateFormFromTicket() mid-session and correctly
        // sets `ticket` + shows the banner -- but since nothing was in
        // sessionStorage at PAGE LOAD, that gated block already returned
        // early and this hook was simply never wired up for the rest of
        // that page session. The save handler's guard
        // (typeof window.__onRetailSaleSaved === 'function') then just
        // silently found nothing to call. Assigning it here instead --
        // unconditionally, once, up front -- covers both ways a ticket
        // can become active. Safe to always wire up: showSendToDispatchPopup()
        // itself already no-ops via `if (!ticket) return;` whenever
        // there's no active ticket at all (e.g. a walk-in sale with no
        // queue ticket involved), so this changes nothing for that case.
        window.__onRetailSaleSaved = function () {
            showSendToDispatchPopup();
        };

        // ---- Pre-select the customer + show the "Serving Token #N"
        // banner for whichever ticket is current right now. ----
        function hydrateFormFromTicket(t) {
            ticket = t;
            sessionStorage.setItem('activeQueueTicket', JSON.stringify(t));

            const wantsNhima = ticket.customerType === 'NHIMA';
            const typeBtn = document.querySelector(`.retail-client-btn[data-type="${wantsNhima ? 'NHIMA' : 'REGULAR'}"]`);
            if (typeBtn) typeBtn.click();

            if (wantsNhima) {
                pollForOptionAndSelect('retailNhimaNumber', ticket.nhimaNumber, 15);
            } else {
                pollForOptionAndSelect('retailRegPhone', ticket.phone, 15);
            }

            document.getElementById('queueBridgeBanner')?.remove();
            const banner = document.createElement('div');
            banner.id = 'queueBridgeBanner';
            // 🔥 CHANGED: rounded/shadowed to match the .pos-card language
            // used everywhere else on this screen (12px radius, subtle
            // shadow) instead of the flatter 8px box this was before --
            // part of the same "looks quite rushed" cleanup as the Call
            // Next card above.
            banner.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; background:#eff6ff; border:1px solid #bfdbfe; color:#1e3a8a; padding:12px 16px; border-radius:12px; margin-bottom:16px; font-size:0.85rem; box-shadow:0 1px 3px rgba(15,23,42,0.06);';
            banner.innerHTML = `
                <span><i class="fa-solid fa-ticket" style="color:#2563eb;"></i>
                    Serving <strong>Token #${ticket.tokenNumber}</strong> -- ${ticket.patientName}.
                    Saving the sale sends them to Dispensing and calls the next patient automatically.
                </span>
                <span style="display:flex; gap:8px;">
                    <button type="button" id="queueBridgeSendBtn" class="btn btn-success btn-sm"><i class="fa-solid fa-check"></i> Send to Dispensing Now</button>
                    <button type="button" id="queueBridgeDismissBtn" class="btn btn-outline btn-sm"><i class="fa-solid fa-clock"></i> Send to Pending (No-Show)</button>
                </span>
            `;
            workspaceContent.insertAdjacentElement('afterbegin', banner);

            document.getElementById('queueBridgeSendBtn')?.addEventListener('click', async () => {
                const sent = ticket;
                await advanceCurrentTicketToDispensing();
                ticket = null;
                const b = document.getElementById('queueBridgeBanner');
                if (b) {
                    b.style.background = '#f0fdf4';
                    b.style.borderColor = '#bbf7d0';
                    b.style.color = '#065f46';
                    b.innerHTML = `<span><i class="fa-solid fa-circle-check" style="color:#059669;"></i> Token #${sent.tokenNumber} sent to the Dispensing queue.</span>`;
                    setTimeout(() => b.remove(), 4000);
                }
            });
            // 🔥 FIX: "Dismiss" used to only clear this browser tab's own
            // sessionStorage -- it never touched the database at all, so
            // the ticket stayed stuck on status='serving_billing' forever
            // (never shown as waiting, pending, or skipped anywhere,
            // effectively lost). A no-show now properly moves to
            // 'pending' via send_ticket_to_pending() -- visible in the
            // Pending (No-Show) list on the CRM registration screen,
            // where staff recall the patient as PRIORITY the moment they
            // actually turn up -- and immediately calls the next waiting
            // billing patient into this same counter, same as finishing
            // a sale does.
            document.getElementById('queueBridgeDismissBtn')?.addEventListener('click', async () => {
                if (!ticket) return;
                if (!confirm(`Send Token #${ticket.tokenNumber} (${ticket.patientName}) to Pending? They'll be off this counter and can be recalled as priority once they arrive.`)) return;
                const dismissed = ticket;
                try {
                    await supabaseClient.rpc('send_ticket_to_pending', { p_ticket_id: dismissed.id });
                } catch (e) {
                    console.warn('Queue bridge: could not send ticket to pending:', e);
                }
                sessionStorage.removeItem('activeQueueTicket');
                document.getElementById('queueBridgeBanner')?.remove();
                ticket = null;
                showQueueToast(`Token #${dismissed.tokenNumber} sent to Pending. `, true);
                await callNextForThisCounter(null);
            });
        }

        async function advanceCurrentTicketToDispensing() {
            if (!ticket) return;
            try {
                await supabaseClient.rpc('complete_billing_ticket', { p_ticket_id: ticket.id });
            } catch (e) {
                console.warn('Queue bridge: could not advance ticket to dispensing:', e);
            }
            sessionStorage.removeItem('activeQueueTicket');
        }

        // ---- "Send to Dispatch" popup, shown right after a completed
        // sale finishes printing (replaces the old print-confirmation
        // popup -- see the save handler above and the repurposed
        // #retailPrintModal shell it drives). ----
        function showSendToDispatchPopup() {
            if (!ticket) return;
            const modalEl = document.getElementById('retailPrintModal');
            const yesBtn = document.getElementById('retailPrintYesBtn');
            const noBtn = document.getElementById('retailPrintNoBtn');
            if (!modalEl || !yesBtn || !noBtn) return;

            const iconEl = modalEl.querySelector('i.fa-solid');
            const titleEl = modalEl.querySelector('h3');
            const messageEl = modalEl.querySelector('p');
            if (iconEl) iconEl.className = 'fa-solid fa-bell';
            if (titleEl) titleEl.textContent = 'Sale Saved!';
            if (messageEl) messageEl.textContent = `Send Token #${ticket.tokenNumber} (${ticket.patientName}) to Dispensing and call the next patient?`;
            modalEl.style.display = 'flex';

            // Strip any previously-attached handlers -- this popup can
            // show more than once per page load (several sales in a row
            // without navigating away).
            const newYesBtn = yesBtn.cloneNode(true);
            const newNoBtn = noBtn.cloneNode(true);
            yesBtn.parentNode.replaceChild(newYesBtn, yesBtn);
            noBtn.parentNode.replaceChild(newNoBtn, noBtn);
            newYesBtn.innerHTML = '<i class="fa-solid fa-forward"></i> Send to Dispatch';
            newNoBtn.textContent = 'Not Now';

            newYesBtn.onclick = async function () {
                modalEl.style.display = 'none';
                const sent = ticket;
                await advanceCurrentTicketToDispensing();
                document.getElementById('queueBridgeBanner')?.remove();
                ticket = null;
                await callNextForThisCounter(sent);
            };
            newNoBtn.onclick = function () {
                modalEl.style.display = 'none';
            };
        }

        // ---- Call the next waiting billing ticket for this counter --
        // same RPC + same sessionStorage/event sync the persistent queue
        // bar uses, so the bar (and the Dashboard's dispatch card) update
        // immediately without a page reload. Used both automatically
        // (right after a sale is sent to Dispensing, with justSentTicket
        // set -- see showSendToDispatchPopup() above) and manually (the
        // "Call Next Patient" button wired just below, with
        // justSentTicket left null). ----
        async function callNextForThisCounter(justSentTicket) {
            const counter = sessionStorage.getItem('staffCounter');
            const prefix = justSentTicket ? `Token #${justSentTicket.tokenNumber} sent to Dispensing. ` : '';

            if (!counter) {
                showQueueToast(justSentTicket
                    ? `${prefix}`.trim()
                    : `You're not logged in to a billing counter -- pick one from the queue bar at the top first.`, !justSentTicket);
                return; // this login isn't working a billing counter -- nothing to call
            }

            try {
                const { data: rawNextTicket, error } = await supabaseClient.rpc('call_next_ticket', { p_stage: 'billing', p_counter: counter });
                if (error) throw error;

                // 🔥 FIX: call_next_ticket() is declared to RETURN a single
                // queue_tickets row (not SETOF) -- when the billing queue is
                // genuinely empty, Postgres still hands back ONE row where
                // every column is null instead of "no rows" (confirmed
                // directly against the database), and that object is
                // truthy in JS. Every `if (nextTicket)` below used to treat
                // that empty row as a real ticket -- exactly the reported
                // bug: attending the last patient in the queue showed
                // "null" instead of the normal "no more patients" toast.
                // .id is only null on that empty row, never on a real
                // ticket, so it's what tells the two cases apart.
                const nextTicket = (rawNextTicket && rawNextTicket.id) ? rawNextTicket : null;

                if (nextTicket) {
                    sessionStorage.setItem('queueServingTicket_billing', JSON.stringify(nextTicket));
                } else {
                    sessionStorage.removeItem('queueServingTicket_billing');
                }
                window.dispatchEvent(new CustomEvent('queueServingChanged', { detail: { stage: 'billing', ticket: nextTicket || null } }));

                if (nextTicket) {
                    showQueueToast(`${prefix}Now serving Token #${nextTicket.token_number} -- ${nextTicket.patient_name}.`);
                    hydrateFormFromTicket({
                        id: nextTicket.id,
                        tokenNumber: nextTicket.token_number,
                        patientName: nextTicket.patient_name,
                        customerId: nextTicket.customer_id,
                        customerType: nextTicket.customer_type,
                        phone: nextTicket.phone,
                        nhimaNumber: nextTicket.nhima_number
                    });
                } else {
                    showQueueToast(`${prefix}No more patients waiting for billing right now.`);
                }
            } catch (e) {
                console.warn('Queue bridge: could not call next patient:', e);
                showQueueToast(`${prefix}Could not call the next patient -- try again, or use the queue bar at the top.`, true);
            }
        }

        // ---- Manual "Call Next Patient" button (NHIMA panel) -- see
        // the "ADDED" note at the top of this IIFE. Wired unconditionally
        // (not gated behind an incoming activeQueueTicket like the INIT
        // block below), and only actually shown when this login is
        // working a real billing counter. ----
        (function initManualCallNextButton() {
            const wrap = document.getElementById('retailCallNextWrap');
            const btn = document.getElementById('retailCallNextBtn');
            const btnLabel = document.getElementById('retailCallNextBtnLabel');
            const waitingBadge = document.getElementById('retailCallNextWaitingBadge');
            if (!wrap || !btn) return;

            const myCounter = sessionStorage.getItem('staffCounter');
            const isBillingCounter = myCounter === 'Counter 1' || myCounter === 'Counter 2' || myCounter === 'Counter 3';
            if (!isBillingCounter) {
                wrap.style.display = 'none';
                return;
            }
            wrap.style.display = 'block';

            async function loadBillingWaitingCount() {
                try {
                    const today = new Date().toISOString().split('T')[0];
                    const { count, error } = await supabaseClient
                        .from('queue_tickets')
                        .select('id', { count: 'exact', head: true })
                        .eq('queue_date', today)
                        .eq('status', 'waiting_billing');
                    if (error) throw error;
                    if (waitingBadge) waitingBadge.textContent = `${count || 0} waiting`;
                } catch (e) {
                    console.warn('Could not load billing waiting count:', e);
                }
            }
            loadBillingWaitingCount();

            // Window-handler-replace pattern (same as the Dashboard's
            // dispatch card) -- this script can be injected more than once
            // per page load (re-navigating into Retail POS), so swap out
            // any previous listener instead of stacking duplicates on
            // `window`.
            if (window.__retailCallNextWaitingHandler) {
                window.removeEventListener('queueWaitingCountChanged', window.__retailCallNextWaitingHandler);
            }
            window.__retailCallNextWaitingHandler = function (e) {
                if (e.detail && e.detail.stage === 'billing' && waitingBadge) {
                    waitingBadge.textContent = `${e.detail.count} waiting`;
                }
            };
            window.addEventListener('queueWaitingCountChanged', window.__retailCallNextWaitingHandler);

            btn.addEventListener('click', async () => {
                if (ticket) {
                    showQueueToast(`You're already serving Token #${ticket.tokenNumber} -- send them to Dispensing or Dismiss first.`, true);
                    return;
                }
                btn.disabled = true;
                if (btnLabel) btnLabel.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Calling...';
                try {
                    await callNextForThisCounter(null);
                } finally {
                    btn.disabled = false;
                    if (btnLabel) btnLabel.innerHTML = '<i class="fa-solid fa-forward"></i> Call Next Patient';
                }
            });
        })();

        // ---- INIT: only do anything if this POS session actually
        // started from "Open in POS" on the queue bar. (window.__onRetailSaleSaved
        // is now wired up unconditionally further up -- see that comment --
        // so it no longer needs to happen here too.) ----
        const raw = sessionStorage.getItem('activeQueueTicket');
        if (!raw) return;
        let initialTicket;
        try { initialTicket = JSON.parse(raw); } catch (e) { sessionStorage.removeItem('activeQueueTicket'); return; }
        if (!initialTicket || !initialTicket.id) return;

        hydrateFormFromTicket(initialTicket);
    } catch (e) {
        console.warn('Queue bridge init failed (non-fatal, POS unaffected):', e);
    }
})();