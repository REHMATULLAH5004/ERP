// ============================================================
// SHARED CREDIT NOTES (Retail + Wholesale)
// Replaces deleting an invoice. A credit note keeps the invoice, puts the
// stock back (or not), and posts the accounting -- all in ONE database step
// (the issue_sale_credit_note function; Admin / Manager only, checked there).
//
//   window.openCreditNoteModal(saleDbId, { onDone })
//   window.printCreditNote(creditNoteId)
// ============================================================
(function () {
    'use strict';

    const IMG = {
        wholesale: 'assets/images/griffins-pharmaceuticals-logo.png',
        retail:    'assets/images/griffins-medicals-retail-logo.png',
        nhima:     'assets/images/griffins-medicals-nhima-logo.png',
        staff:     'assets/images/griffins-medicals-staff-logo.png',
        online:    'assets/images/griffins-medicals-online-logo.png'
    };

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function money(n) {
        return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
    function cleanError(e) {
        let m = (e && (e.message || e.details)) || String(e);
        return m.replace(/^error:\s*/i, '');
    }
    function logoFor(clientType, subType) {
        if (clientType === 'WHOLESALE') return IMG.wholesale;
        if (subType === 'NHIMA') return IMG.nhima;
        if (subType === 'STAFF') return IMG.staff;
        if (subType === 'ONLINE') return IMG.online;
        return IMG.retail;
    }

    // ---------------------------------------------------------------
    // PRINT
    // ---------------------------------------------------------------
    async function printCreditNote(creditNoteId) {
        try {
            const { data: cn, error } = await supabaseClient
                .from('sale_credit_notes').select('*').eq('id', creditNoteId).maybeSingle();
            if (error) throw error;
            if (!cn) { alert('Credit note not found.'); return; }
            const { data: lines, error: lErr } = await supabaseClient
                .from('sale_credit_note_lines').select('*').eq('credit_note_id', cn.id).order('created_at');
            if (lErr) throw lErr;

            const logo = new URL(logoFor(cn.client_type, cn.client_sub_type), document.baseURI).href;
            const date = new Date(cn.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
            const settle = {
                CASH: 'Refunded in cash',
                BANK: 'Refunded to bank / mobile money',
                ACCOUNT: 'Credited to the customer account'
            }[cn.refund_to] || (cn.client_sub_type === 'NHIMA' ? 'Deducted from the NHIMA claim' : 'Deducted from the amount the customer owes');
            const rows = (lines || []).map(l => `
                <tr>
                    <td>${esc(l.product_name || '-')}</td>
                    <td style="text-align:center;">${esc(l.pack_size || '')}</td>
                    <td style="text-align:center;">${l.quantity}</td>
                    <td style="text-align:center;">${l.disposition === 'DAMAGED' ? 'Damaged / expired' : 'Back on shelf'}</td>
                    <td style="text-align:right;">${money(l.line_amount)}</td>
                </tr>`).join('');

            const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(cn.credit_note_number)}</title>
<style>
 @page { size: A4; margin: 14mm; }
 body { font-family: Arial, Helvetica, sans-serif; color:#000; font-size:12px; }
 .top { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #000; padding-bottom:10px; }
 .top img { max-height:70px; max-width:280px; }
 h1 { margin:0; font-size:22px; letter-spacing:1px; text-align:right; }
 .meta { text-align:right; margin-top:4px; }
 .box { margin-top:12px; display:flex; justify-content:space-between; gap:20px; }
 .box div { flex:1; }
 table { width:100%; border-collapse:collapse; margin-top:14px; }
 th, td { border:1px solid #000; padding:6px 8px; }
 th { background:#eee; text-align:left; }
 .tot { margin-top:10px; text-align:right; font-size:15px; font-weight:bold; }
 .sig { margin-top:40px; display:flex; justify-content:space-between; }
 .sig div { width:40%; border-top:1px solid #000; padding-top:4px; text-align:center; }
</style></head><body>
<div class="top"><img src="${logo}" alt="Griffins"><div><h1>CREDIT NOTE</h1>
 <div class="meta"><b>${esc(cn.credit_note_number)}</b><br>${esc(date)}</div></div></div>
<div class="box">
 <div><b>Customer</b><br>${esc(cn.customer_name || 'Walk-in customer')}</div>
 <div><b>Against invoice</b><br>${esc(cn.sale_number)}</div>
 <div><b>Reason</b><br>${esc(cn.reason)}</div>
</div>
<table><thead><tr><th>Item</th><th style="text-align:center;">Pack</th><th style="text-align:center;">Qty credited</th><th style="text-align:center;">Stock</th><th style="text-align:right;">Amount (ZK)</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="tot">Total credited: ZK ${money(cn.total_amount)}</div>
<div style="margin-top:8px;">${esc(settle)}${cn.refund_amount > 0 ? ` &middot; refunded now: ZK ${money(cn.refund_amount)}` : ''}</div>
<div class="sig"><div>Issued by (${esc(cn.created_by_role || '')})</div><div>Customer</div></div>
</body></html>`;

            const iframe = document.createElement('iframe');
            iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
            document.body.appendChild(iframe);
            const doc = iframe.contentWindow.document;
            doc.open(); doc.write(html); doc.close();
            const go = () => {
                try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch (e) { console.error(e); }
                setTimeout(() => iframe.remove(), 60000);
            };
            const img = doc.querySelector('img');
            if (img && !img.complete) { img.onload = go; img.onerror = go; setTimeout(go, 2500); } else { setTimeout(go, 300); }
        } catch (e) {
            console.error('printCreditNote failed:', e);
            alert('Could not print the credit note: ' + cleanError(e));
        }
    }

    // ---------------------------------------------------------------
    // MODAL
    // ---------------------------------------------------------------
    async function openCreditNoteModal(saleDbId, opts) {
        opts = opts || {};
        try {
            const { data: sale, error } = await supabaseClient.from('sales').select('*').eq('id', saleDbId).maybeSingle();
            if (error) throw error;
            if (!sale) { alert('This invoice no longer exists.'); return; }
            if (sale.is_quotation) { alert('A quotation has no accounting, so it cannot have a credit note.'); return; }

            const { data: items, error: iErr } = await supabaseClient.from('sale_items').select('*').eq('sale_id', sale.id).order('created_at');
            if (iErr) throw iErr;
            if (!items || items.length === 0) { alert('This invoice has no item lines, so it cannot be credited here.'); return; }

            const pids = [...new Set(items.map(i => i.product_id).filter(Boolean))];
            const names = {};
            if (pids.length) {
                const { data: prods } = await supabaseClient.from('products').select('id, product_name').in('id', pids);
                (prods || []).forEach(p => { names[p.id] = p.product_name; });
            }
            const { data: prevNotes } = await supabaseClient.from('sale_credit_notes').select('*').eq('sale_id', sale.id).eq('status', 'POSTED').order('created_at');
            const noteIds = (prevNotes || []).map(n => n.id);
            const prevQty = {};
            if (noteIds.length) {
                const { data: pl } = await supabaseClient.from('sale_credit_note_lines').select('sale_item_id, quantity, credit_note_id').in('credit_note_id', noteIds);
                (pl || []).forEach(l => { prevQty[l.sale_item_id] = (prevQty[l.sale_item_id] || 0) + l.quantity; });
            }

            const itemsTotal = items.reduce((s, i) => s + (Number(i.total) || 0), 0);
            const grand = Number(sale.grand_total) || 0;
            const credited = Number(sale.credited_amount) || 0;
            const ptype = (sale.payment && sale.payment.type) || '';
            const isNhima = sale.client_sub_type === 'NHIMA';
            const isCreditSale = isNhima || ptype === 'Credit';
            const rows = items.map(i => ({
                id: i.id, name: names[i.product_id] || 'Item', pack: i.pack_size || '',
                sold: i.quantity, done: prevQty[i.id] || 0, total: Number(i.total) || 0
            }));
            const anyLeft = rows.some(r => r.sold - r.done > 0);
            if (!anyLeft) { alert('Everything on this invoice has already been credited.'); return; }

            const old = document.getElementById('creditNoteOverlay');
            if (old) old.remove();
            const ov = document.createElement('div');
            ov.id = 'creditNoteOverlay';
            ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:10000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px;';

            const rowsHtml = rows.map((r, idx) => {
                const left = r.sold - r.done;
                return `<tr>
                  <td style="padding:6px 8px;">${esc(r.name)}</td>
                  <td style="padding:6px 8px;text-align:center;">${esc(r.pack)}</td>
                  <td style="padding:6px 8px;text-align:center;">${r.sold}</td>
                  <td style="padding:6px 8px;text-align:center;">${r.done}</td>
                  <td style="padding:6px 8px;text-align:center;">${left > 0
                      ? `<input type="number" class="cn-qty" data-idx="${idx}" min="0" max="${left}" step="1" value="0" style="width:70px;padding:4px;text-align:center;border:1px solid #cbd5e1;border-radius:4px;">`
                      : '<span style="color:#94a3b8;">done</span>'}</td>
                  <td style="padding:6px 8px;text-align:center;">${left > 0
                      ? `<select class="cn-dispo" data-idx="${idx}" style="padding:4px;border:1px solid #cbd5e1;border-radius:4px;"><option value="RESTOCK">Back on shelf</option><option value="DAMAGED">Damaged / expired</option></select>` : ''}</td>
                  <td style="padding:6px 8px;text-align:right;" class="cn-amt" data-idx="${idx}">0.00</td>
                </tr>`;
            }).join('');

            let settleHtml;
            if (isNhima) {
                settleHtml = `<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;padding:10px;border-radius:6px;">NHIMA invoice: the credit reduces the NHIMA claim amount. There is no cash refund.</div>`;
            } else if (isCreditSale) {
                settleHtml = `<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;padding:10px;border-radius:6px;margin-bottom:8px;">Credit invoice: the credit reduces what the customer owes.</div>
                  <label style="font-size:12px;color:#475569;">Only if the customer has already paid more than the new balance and you are paying that back now:</label>
                  <div style="display:flex;gap:8px;margin-top:4px;">
                    <input id="cnOverpay" type="number" min="0" step="0.01" value="0" style="width:140px;padding:6px;border:1px solid #cbd5e1;border-radius:4px;">
                    <select id="cnOverpayMethod" style="padding:6px;border:1px solid #cbd5e1;border-radius:4px;"><option value="CASH">Cash</option><option value="BANK">Bank / mobile money</option></select>
                  </div>`;
            } else {
                settleHtml = `<div style="font-weight:600;margin-bottom:6px;">How is the customer repaid?</div>
                  <label style="display:block;margin:4px 0;"><input type="radio" name="cnRefund" value="CASH" checked> Cash refund (taken from the cash drawer)</label>
                  <label style="display:block;margin:4px 0;"><input type="radio" name="cnRefund" value="BANK"> Bank / mobile money refund</label>
                  ${sale.customer_id ? `<label style="display:block;margin:4px 0;"><input type="radio" name="cnRefund" value="ACCOUNT"> Credit on the customer's account</label>` : ''}`;
            }

            const prevHtml = (prevNotes || []).length ? `
                <div style="margin-top:14px;"><div style="font-weight:600;margin-bottom:4px;">Earlier credit notes on this invoice</div>
                ${(prevNotes || []).map(n => `<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:4px;margin-bottom:4px;">
                    <span>${esc(n.credit_note_number)} &middot; ${new Date(n.created_at).toLocaleDateString()} &middot; K${money(n.total_amount)}</span>
                    <button type="button" class="cn-reprint" data-id="${n.id}" style="background:#0f766e;color:#fff;border:none;border-radius:4px;padding:3px 10px;cursor:pointer;">Print</button></div>`).join('')}</div>` : '';

            ov.innerHTML = `
              <div style="background:#fff;border-radius:10px;max-width:860px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.3);">
                <div style="padding:14px 18px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;">
                  <div><div style="font-size:1.1rem;font-weight:700;">Credit Note &middot; ${esc(sale.sale_id)}</div>
                  <div style="font-size:.8rem;color:#64748b;">${esc((sale.customer_data && (sale.customer_data.full_name || sale.customer_data.customer_name)) || 'Walk-in customer')} &middot; invoice K${money(grand)} &middot; already credited K${money(credited)}</div></div>
                  <button type="button" id="cnClose" style="background:none;border:none;font-size:1.4rem;cursor:pointer;">&times;</button>
                </div>
                <div style="padding:14px 18px;">
                  <div style="overflow:auto;"><table style="width:100%;border-collapse:collapse;font-size:.85rem;">
                    <thead><tr style="background:#f1f5f9;"><th style="padding:6px 8px;text-align:left;">Item</th><th>Pack</th><th>Sold</th><th>Credited</th><th>Credit now</th><th>Stock</th><th style="text-align:right;padding-right:8px;">Amount (K)</th></tr></thead>
                    <tbody>${rowsHtml}</tbody></table></div>
                  <div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    <button type="button" id="cnAll" style="background:#e2e8f0;border:none;border-radius:4px;padding:5px 12px;cursor:pointer;">Credit everything left</button>
                    <span style="margin-left:auto;font-weight:700;">Credit total: K<span id="cnTotal">0.00</span></span>
                  </div>
                  <div style="margin-top:14px;">${settleHtml}</div>
                  <div style="margin-top:14px;"><label style="font-weight:600;">Reason (required)</label>
                    <textarea id="cnReason" rows="2" placeholder="e.g. Customer returned the medicine / wrong item sold / invoice made by mistake" style="width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:6px;margin-top:4px;"></textarea></div>
                  <div style="margin-top:8px;font-size:.78rem;color:#64748b;">The invoice stays on record. The credit note is dated today. "Back on shelf" puts the quantity back in its batch; "Damaged / expired" does not.</div>
                  ${prevHtml}
                  <div id="cnError" style="display:none;margin-top:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:8px 10px;border-radius:6px;"></div>
                </div>
                <div style="padding:12px 18px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px;">
                  <button type="button" id="cnCancel" style="background:#e2e8f0;border:none;border-radius:6px;padding:8px 16px;cursor:pointer;">Cancel</button>
                  <button type="button" id="cnSubmit" style="background:#dc2626;color:#fff;border:none;border-radius:6px;padding:8px 18px;cursor:pointer;font-weight:600;">Issue Credit Note</button>
                </div>
              </div>`;
            document.body.appendChild(ov);

            const $ = sel => ov.querySelector(sel);
            const close = () => ov.remove();
            $('#cnClose').onclick = close; $('#cnCancel').onclick = close;
            ov.querySelectorAll('.cn-reprint').forEach(b => b.onclick = () => printCreditNote(b.dataset.id));

            function currentLines() {
                const out = [];
                ov.querySelectorAll('.cn-qty').forEach(inp => {
                    const idx = +inp.dataset.idx; const q = parseInt(inp.value, 10) || 0;
                    if (q > 0) out.push({ sale_item_id: rows[idx].id, quantity: q, disposition: ov.querySelector(`.cn-dispo[data-idx="${idx}"]`).value });
                });
                return out;
            }
            function recalc() {
                let est = 0, allDone = true;
                rows.forEach((r, idx) => {
                    const inp = ov.querySelector(`.cn-qty[data-idx="${idx}"]`);
                    const left = r.sold - r.done;
                    const q = inp ? Math.min(Math.max(parseInt(inp.value, 10) || 0, 0), left) : 0;
                    if (inp && String(q) !== inp.value && inp.value !== '') inp.value = q;
                    const a = itemsTotal > 0 && r.sold > 0 ? r2(grand * (r.total * q / r.sold) / itemsTotal) : 0;
                    const cell = ov.querySelector(`.cn-amt[data-idx="${idx}"]`); if (cell) cell.textContent = money(a);
                    est += a;
                    if (left - q > 0) allDone = false;
                });
                if (allDone) est = grand - credited;
                $('#cnTotal').textContent = money(Math.max(est, 0));
            }
            ov.querySelectorAll('.cn-qty').forEach(i => i.addEventListener('input', recalc));
            $('#cnAll').onclick = () => {
                rows.forEach((r, idx) => { const inp = ov.querySelector(`.cn-qty[data-idx="${idx}"]`); if (inp) inp.value = r.sold - r.done; });
                recalc();
            };
            recalc();

            $('#cnSubmit').onclick = async () => {
                const err = $('#cnError'); err.style.display = 'none';
                const lines = currentLines();
                const reason = ($('#cnReason').value || '').trim();
                if (lines.length === 0) { err.textContent = 'Enter a quantity for at least one item.'; err.style.display = 'block'; return; }
                if (reason.length < 3) { err.textContent = 'Please type the reason for the credit note.'; err.style.display = 'block'; return; }
                let refundTo = null, over = 0;
                if (isNhima) { refundTo = null; }
                else if (isCreditSale) {
                    over = parseFloat(($('#cnOverpay') || {}).value) || 0;
                    refundTo = over > 0 ? $('#cnOverpayMethod').value : null;
                } else {
                    const sel = ov.querySelector('input[name="cnRefund"]:checked'); refundTo = sel ? sel.value : 'CASH';
                }
                const summary = `Issue this credit note for K${$('#cnTotal').textContent} on ${sale.sale_id}?\n\nThis keeps the invoice, posts the accounting entries today, and cannot be undone.`;
                if (!confirm(summary)) return;
                const btn = $('#cnSubmit'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Saving...';
                try {
                    const { data, error } = await supabaseClient.rpc('issue_sale_credit_note', {
                        p_sale_id: sale.id, p_reason: reason, p_lines: lines, p_refund_to: refundTo, p_overpay_refund: over
                    });
                    if (error) throw error;
                    close();
                    const wantPrint = confirm(`✅ Credit note ${data.credit_note_number} issued for K${money(data.total)}.\n\nPrint it now?`);
                    if (wantPrint) printCreditNote(data.id);
                    if (typeof opts.onDone === 'function') opts.onDone(data);
                } catch (e) {
                    console.error('issue_sale_credit_note failed:', e);
                    err.textContent = cleanError(e); err.style.display = 'block';
                    btn.disabled = false; btn.textContent = label;
                }
            };
        } catch (e) {
            console.error('openCreditNoteModal failed:', e);
            alert('Could not open the credit note screen: ' + cleanError(e));
        }
    }

    window.openCreditNoteModal = openCreditNoteModal;
    window.printCreditNote = printCreditNote;
})();
