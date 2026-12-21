/*
 * QR Code encoder — self-contained, no dependencies (ISO/IEC 18004).
 *
 * Encodes text as UTF-8 bytes in byte mode, versions 1-40, ECC levels
 * L/M/Q/H, with automatic version selection and mask optimization.
 *
 *   QR.encode("hello", "M") -> {
 *       size: 21,             // modules per side (quiet zone excluded)
 *       modules: [[bool...]], // modules[y][x], true = dark
 *       version, ecc, mask, byteCount
 *   }
 *
 * Ported from the reference algorithm by Nayuki (MIT), compacted for
 * use in EveryCalc. Rendering/downloading lives in qrcode.html.
 */
var QR = (function () {
	'use strict';

	// Number of error-correction codewords per block, indexed by version (1..40).
	var ECC_PER_BLOCK = {
		L: [-1,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
		M: [-1,10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28],
		Q: [-1,13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
		H: [-1,17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30]
	};
	var NUM_BLOCKS = {
		L: [-1,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
		M: [-1,1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
		Q: [-1,1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
		H: [-1,1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81]
	};
	var ECL_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

	function numRawDataModules(ver) {
		var result = (16 * ver + 128) * ver + 64;
		if (ver >= 2) {
			var na = Math.floor(ver / 7) + 2;
			result -= (25 * na - 10) * na - 55;
			if (ver >= 7) result -= 36;
		}
		return result;
	}

	function numDataCodewords(ver, ecl) {
		return Math.floor(numRawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver];
	}

	function maxByteCapacity(ver, ecl) {
		var headerBits = 4 + (ver <= 9 ? 8 : 16);
		return Math.floor((numDataCodewords(ver, ecl) * 8 - headerBits) / 8);
	}

	// UTF-8 encode, with U+FFFD for unpaired surrogates.
	function utf8Bytes(str) {
		var out = [];
		for (var i = 0; i < str.length; i++) {
			var c = str.charCodeAt(i);
			if (c < 0x80) {
				out.push(c);
			} else if (c < 0x800) {
				out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
			} else if (c < 0xD800 || c > 0xDFFF) {
				out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
			} else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length &&
			           str.charCodeAt(i + 1) >= 0xDC00 && str.charCodeAt(i + 1) <= 0xDFFF) {
				var cp = 0x10000 + ((c - 0xD800) << 10) + (str.charCodeAt(i + 1) - 0xDC00);
				out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F),
				         0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
				i++;
			} else {
				out.push(0xEF, 0xBF, 0xBD);
			}
		}
		return out;
	}

	function appendBits(bb, val, len) {
		for (var i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
	}

	function makeDataCodewords(bytes, ver, ecl) {
		var bb = [];
		appendBits(bb, 0x4, 4);                       // byte mode
		appendBits(bb, bytes.length, ver <= 9 ? 8 : 16);
		for (var i = 0; i < bytes.length; i++) appendBits(bb, bytes[i], 8);
		var capacity = numDataCodewords(ver, ecl) * 8;
		appendBits(bb, 0, Math.min(4, capacity - bb.length));   // terminator
		appendBits(bb, 0, (8 - bb.length % 8) % 8);             // byte boundary
		for (var pad = 0; bb.length < capacity; pad++)
			appendBits(bb, pad % 2 === 0 ? 0xEC : 0x11, 8);
		var out = [];
		for (var j = 0; j < bb.length; j += 8) {
			var b = 0;
			for (var k = 0; k < 8; k++) b = (b << 1) | bb[j + k];
			out.push(b);
		}
		return out;
	}

	// --- Reed-Solomon over GF(256), primitive polynomial 0x11D ---
	function rsMultiply(x, y) {
		var z = 0;
		for (var i = 7; i >= 0; i--) {
			z = (z << 1) ^ ((z >>> 7) * 0x11D);
			z ^= ((y >>> i) & 1) * x;
		}
		return z & 0xFF;
	}

	function rsDivisor(degree) {
		var result = [];
		for (var i = 0; i < degree - 1; i++) result.push(0);
		result.push(1);
		var root = 1;
		for (var i = 0; i < degree; i++) {
			for (var j = 0; j < result.length; j++) {
				result[j] = rsMultiply(result[j], root);
				if (j + 1 < result.length) result[j] ^= result[j + 1];
			}
			root = rsMultiply(root, 0x02);
		}
		return result;
	}

	function rsRemainder(data, divisor) {
		var result = [];
		for (var i = 0; i < divisor.length; i++) result.push(0);
		for (var d = 0; d < data.length; d++) {
			var factor = data[d] ^ result.shift();
			result.push(0);
			for (var j = 0; j < divisor.length; j++)
				result[j] ^= rsMultiply(divisor[j], factor);
		}
		return result;
	}

	function addEccAndInterleave(data, ver, ecl) {
		var numBlocks = NUM_BLOCKS[ecl][ver];
		var blockEccLen = ECC_PER_BLOCK[ecl][ver];
		var rawCodewords = Math.floor(numRawDataModules(ver) / 8);
		var numShortBlocks = numBlocks - rawCodewords % numBlocks;
		var shortBlockLen = Math.floor(rawCodewords / numBlocks);
		var blocks = [];
		var rsdiv = rsDivisor(blockEccLen);
		var k = 0;
		for (var i = 0; i < numBlocks; i++) {
			var dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
			k += dat.length;
			var ecc = rsRemainder(dat, rsdiv);
			if (i < numShortBlocks) dat.push(0); // placeholder removed at interleave time
			blocks.push(dat.concat(ecc));
		}
		var result = [];
		for (var i = 0; i < blocks[0].length; i++) {
			for (var j = 0; j < numBlocks; j++) {
				if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks)
					result.push(blocks[j][i]);
			}
		}
		return result;
	}

	function alignmentPositions(ver) {
		if (ver === 1) return [];
		var numAlign = Math.floor(ver / 7) + 2;
		var last = ver * 4 + 10;             // centre 7 modules from the far edge
		var span = last - 6;
		var step = (ver === 32) ? 26 :       // ISO 18004 Annex E anomaly
			Math.ceil(Math.ceil(span / Math.ceil(span / 28)) / 2) * 2;
		var result = [6];
		for (var k = numAlign - 2; k >= 1; k--) result.push(last - k * step);
		result.push(last);
		return result;
	}

	function maskBit(mask, x, y) {
		switch (mask) {
			case 0: return (x + y) % 2 === 0;
			case 1: return y % 2 === 0;
			case 2: return x % 3 === 0;
			case 3: return (x + y) % 3 === 0;
			case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
			case 5: return (x * y) % 2 + (x * y) % 3 === 0;
			case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
			case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
		}
		return false;
	}

	function penalty(modules) {
		var size = modules.length, result = 0, x, y;
		// N1: runs of 5+ identical modules
		for (y = 0; y < size; y++) {
			var rc = false, run = 0;
			for (x = 0; x < size; x++) {
				if (modules[y][x] === rc) { run++; if (run === 5) result += 3; else if (run > 5) result++; }
				else { rc = modules[y][x]; run = 1; }
			}
		}
		for (x = 0; x < size; x++) {
			var rc2 = false, run2 = 0;
			for (y = 0; y < size; y++) {
				if (modules[y][x] === rc2) { run2++; if (run2 === 5) result += 3; else if (run2 > 5) result++; }
				else { rc2 = modules[y][x]; run2 = 1; }
			}
		}
		// N2: 2x2 blocks of a single color
		for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
			var c = modules[y][x];
			if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
		}
		// N3: finder-like 1:1:3:1:1 patterns with four white modules on either side
		var p1 = [true,false,true,true,true,false,true,false,false,false,false];
		var p2 = [false,false,false,false,true,false,true,true,true,false,true];
		function scan(row, i) {
			var a = true, b = true;
			for (var k = 0; k < 11; k++) {
				if (row[i + k] !== p1[k]) a = false;
				if (row[i + k] !== p2[k]) b = false;
			}
			return (a ? 40 : 0) + (b ? 40 : 0);
		}
		for (y = 0; y < size; y++) for (x = 0; x <= size - 11; x++) result += scan(modules[y], x);
		for (x = 0; x < size; x++) {
			var col = [];
			for (y = 0; y < size; y++) col.push(modules[y][x]);
			for (y = 0; y <= size - 11; y++) result += scan(col, y);
		}
		// N4: deviation from 50% dark coverage
		var dark = 0;
		for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (modules[y][x]) dark++;
		var total = size * size;
		var steps = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
		if (steps < 0) steps = 0;
		result += steps * 10;
		return result;
	}

	function construct(ver, ecl, data) {
		var size = ver * 4 + 17;
		var modules = [], func = [], x, y, i, j;
		for (y = 0; y < size; y++) {
			modules.push(new Array(size).fill(false));
			func.push(new Array(size).fill(false));
		}
		function setF(px, py, dark) {
			if (px >= 0 && px < size && py >= 0 && py < size) {
				modules[py][px] = dark;
				func[py][px] = true;
			}
		}
		function drawFinder(cx, cy) {
			for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
				var dist = Math.max(Math.abs(dx), Math.abs(dy));
				setF(cx + dx, cy + dy, dist !== 2 && dist !== 4);
			}
		}
		function drawAlign(cx, cy) {
			for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
				setF(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
		}
		function drawFormat(mask) {
			var d = (ECL_FORMAT_BITS[ecl] << 3) | mask, rem = d;
			for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
			var bits = (((d << 10) | rem) ^ 0x5412) & 0x7FFF;
			function bit(i) { return ((bits >>> i) & 1) === 1; }
			for (i = 0; i <= 5; i++) setF(8, i, bit(i));
			setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
			for (i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
			for (i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
			for (i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
			setF(8, size - 8, true);
		}
		function drawVersion() {
			if (ver < 7) return;
			var rem = ver;
			for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
			var bits = (ver << 12) | rem;
			for (var i = 0; i < 18; i++) {
				var b = ((bits >>> i) & 1) === 1;
				var a = size - 11 + i % 3, bb = Math.floor(i / 3);
				setF(a, bb, b); setF(bb, a, b);
			}
		}
		function applyMask(mask) {
			for (var y = 0; y < size; y++) for (var x = 0; x < size; x++)
				if (!func[y][x] && maskBit(mask, x, y)) modules[y][x] = !modules[y][x];
		}

		// Function patterns.
		for (i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
		drawFinder(3, 3); drawFinder(size - 4, 3); drawFinder(3, size - 4);
		var align = alignmentPositions(ver);
		for (i = 0; i < align.length; i++) for (j = 0; j < align.length; j++) {
			if (!((i === 0 && j === 0) || (i === 0 && j === align.length - 1) ||
			      (i === align.length - 1 && j === 0)))
				drawAlign(align[i], align[j]);
		}
		drawFormat(0);
		drawVersion();

		// Data placement (zig-zag, right to bottom, skipping function modules).
		var bit = 0;
		for (var right = size - 1; right >= 1; right -= 2) {
			if (right === 6) right = 5;
			for (var vert = 0; vert < size; vert++) {
				for (j = 0; j < 2; j++) {
					x = right - j;
					var upward = ((right + 1) & 2) === 0;
					y = upward ? size - 1 - vert : vert;
					if (!func[y][x]) {
						var dark = false;
						if (bit < data.length * 8) dark = ((data[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
						bit++;
						modules[y][x] = dark;
					}
				}
			}
		}

		// Pick the lowest-penalty of the eight standard masks.
		var bestMask = 0, bestPenalty = Infinity;
		for (var m = 0; m < 8; m++) {
			applyMask(m);
			drawFormat(m);
			var p = penalty(modules);
			if (p < bestPenalty) { bestPenalty = p; bestMask = m; }
			applyMask(m); // undo
		}
		applyMask(bestMask);
		drawFormat(bestMask);
		return { size: size, modules: modules, mask: bestMask };
	}

	function encode(text, ecl) {
		if (typeof ecl === 'undefined') ecl = 'M';
		ecl = String(ecl).toUpperCase();
		if (!(ecl in ECC_PER_BLOCK)) throw new Error('Unknown error-correction level.');
		var bytes = utf8Bytes(String(text));
		if (bytes.length === 0) throw new Error('Enter text to encode.');
		var ver = 1;
		while (ver <= 40 && bytes.length > maxByteCapacity(ver, ecl)) ver++;
		if (ver > 40)
			throw new Error('Text too long (max ' + maxByteCapacity(40, ecl) + ' bytes at level ' + ecl + ').');
		var all = addEccAndInterleave(makeDataCodewords(bytes, ver, ecl), ver, ecl);
		var qr = construct(ver, ecl, all);
		return {
			size: qr.size, modules: qr.modules, version: ver,
			ecc: ecl, mask: qr.mask, byteCount: bytes.length
		};
	}

	return { encode: encode, maxByteCapacity: maxByteCapacity };
})();
