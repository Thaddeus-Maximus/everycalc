// reftables.js — shared helpers for the static/ reference table pages.
//
// All table data is stored in SI base units (mm, mm^2, mm^4, kg/m, ohm/km) and
// converted only for display, following the same convention as units.js.
//
// Page usage:
//   <select id="unit_select"> ... </select> in the topbar (value 0 = metric, 1 = inch)
//   function render() { REF_table('my_table', cols, rows); }
//   <body onload="REF_onload(render)">
//
// Click any body row of a .reftable to pin a highlight on it; click again to clear.
// Pins survive re-renders (unit changes, lookups) because rows are keyed by content.

let REF_MM = false;
const REF_PINNED = new Set();
let REF_RENDER = null;

// f: multiply SI value by f to get the inch-system value
const REF_KINDS = {
	len:  {si: 'mm',    en: 'in',      f: 1 / 25.4,         pm: 2, pe: 3},
	area: {si: 'mm²',   en: 'in²',     f: 1 / 645.16,       sig: 3},
	mom:  {si: 'mm⁴',   en: 'in⁴',     f: 1 / 416231.4256,  sig: 3},
	sec:  {si: 'mm³',   en: 'in³',     f: 1 / 16387.064,    sig: 3},
	wpl:  {si: 'kg/m',  en: 'lb/ft',   f: 0.6719689,        pm: 3, pe: 3},
	res:  {si: 'Ω/km',  en: 'Ω/kft',   f: 0.3048,           sig: 3},
};

function REF_onload(renderFn) {
	REF_RENDER = renderFn;
	const sel = document.getElementById('unit_select');
	if (sel) {
		const saved = localStorage.getItem('ec_ref_units');
		if (saved !== null) sel.value = saved;
		sel.onchange = function() {
			localStorage.setItem('ec_ref_units', sel.value);
			REF_update();
		};
	}
	REF_update();
}

function REF_update() {
	const sel = document.getElementById('unit_select');
	REF_MM = sel ? (sel.value == 0) : false;
	document.querySelectorAll('.unit[data-kind]').forEach(function(el) {
		el.innerHTML = REF_unit(el.dataset.kind);
	});
	if (REF_RENDER) REF_RENDER();
}

function REF_unit(kind) {
	const k = REF_KINDS[kind];
	return '[' + (REF_MM ? k.si : k.en) + ']';
}

function REF_sig(x, sig) {
	if (x === 0) return '0';
	const mag = Math.floor(Math.log10(Math.abs(x)));
	const places = Math.max(0, sig - 1 - mag);
	return x.toFixed(places);
}

// Format an SI value for display in the current unit system.
function REF_fmt(v, kind, places) {
	if (v === null || v === undefined || isNaN(v)) return '&mdash;';
	const k = REF_KINDS[kind];
	const x = REF_MM ? v : v * k.f;
	if (places !== undefined) return x.toFixed(places);
	if (k.sig) return REF_sig(x, k.sig);
	return x.toFixed(REF_MM ? k.pm : k.pe);
}

// Read a numeric input in display units, return SI (NaN if blank/invalid).
function REF_read(id, kind) {
	const x = parseFloat(document.getElementById(id).value);
	if (isNaN(x)) return NaN;
	return REF_MM ? x : x / REF_KINDS[kind || 'len'].f;
}

// Index of the value in vals closest to q (ignores null). -1 if q is NaN.
function REF_nearest(vals, q) {
	if (isNaN(q)) return -1;
	let best = -1, bestErr = Infinity;
	vals.forEach(function(v, i) {
		if (v === null || v === undefined) return;
		const e = Math.abs(v - q);
		if (e < bestErr) { bestErr = e; best = i; }
	});
	return best;
}

// Render a table into <table id=id>.
// cols: [{label, kind?, group?, get?(row)|idx?, fmt?(v,row), places?, cls?, cellClass?(row)}]
//   places -> number, or [metric places, inch places]
//   kind -> numeric SI value formatted with REF_fmt and unit appended to header
//   get  -> function(row) returning the value; default row[column index]
//   group -> consecutive columns sharing a group get a spanning header row
// opts: {key?(row), filter?(row), rowClass?(row)}
function REF_table(id, cols, rows, opts) {
	opts = opts || {};
	const hasGroups = cols.some(function(c) { return c.group; });
	const label = function(c) {
		return c.label + (c.kind ? '<br><span class="refunit">' + REF_unit(c.kind) + '</span>' : '');
	};

	let h = '<thead><tr>';
	for (let i = 0; i < cols.length; i++) {
		const c = cols[i];
		if (!c.group) {
			h += '<th' + (hasGroups ? ' rowspan=2' : '') + '>' + label(c) + '</th>';
			continue;
		}
		let n = 1;
		while (i + n < cols.length && cols[i + n].group === c.group) n++;
		h += '<th colspan=' + n + ' class="grp">' + c.group + '</th>';
		i += n - 1;
	}
	h += '</tr>';
	if (hasGroups) {
		h += '<tr class="subhead">';
		cols.forEach(function(c, i) {
			if (!c.group) return;
			const first = (i === 0 || cols[i - 1].group !== c.group);
			h += '<th' + (first ? ' class="grp"' : '') + '>' + label(c) + '</th>';
		});
		h += '</tr>';
	}
	h += '</thead><tbody>';

	rows.forEach(function(r) {
		if (opts.filter && !opts.filter(r)) return;
		const key = String(opts.key ? opts.key(r) : r[0]);
		let rc = REF_isPinned(id, key) ? 'pinned' : '';
		if (opts.rowClass) rc += ' ' + (opts.rowClass(r) || '');
		h += '<tr data-key="' + key.replace(/"/g, '&quot;') + '"' + (rc.trim() ? ' class="' + rc.trim() + '"' : '') + '>';
		cols.forEach(function(c, i) {
			const v = c.get ? c.get(r) : r[c.idx !== undefined ? c.idx : i];
			let s;
			if (c.fmt) s = c.fmt(v, r);
			else if (c.kind) s = REF_fmt(v, c.kind, Array.isArray(c.places) ? c.places[REF_MM ? 0 : 1] : c.places);
			else s = (v === null || v === undefined) ? '&mdash;' : v;
			let cls = c.cls || '';
			if (c.group && (i === 0 || cols[i - 1].group !== c.group)) cls += ' grp';
			if (c.cellClass) cls += ' ' + (c.cellClass(r) || '');
			h += '<td' + (cls.trim() ? ' class="' + cls.trim() + '"' : '') + '>' + s + '</td>';
		});
		h += '</tr>';
	});
	h += '</tbody>';
	document.getElementById(id).innerHTML = h;
}

function REF_isPinned(tableId, key) { return REF_PINNED.has(tableId + ':' + key); }

document.addEventListener('click', function(e) {
	const tr = e.target.closest('.reftable tbody tr');
	if (!tr) return;
	const k = tr.closest('table').id + ':' + tr.dataset.key;
	if (REF_PINNED.has(k)) REF_PINNED.delete(k); else REF_PINNED.add(k);
	tr.classList.toggle('pinned');
});

// Parse a fraction string like '1-1/4', '3/8', '2' into a number.
function REF_frac(s) {
	s = String(s).trim();
	let m = s.match(/^(\d+)[- ](\d+)\/(\d+)$/);
	if (m) return +m[1] + m[2] / m[3];
	m = s.match(/^(\d+)\/(\d+)$/);
	if (m) return m[1] / m[2];
	return parseFloat(s);
}
