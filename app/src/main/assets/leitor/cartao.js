/* ELBS — cartão-resposta (layout 2) em JavaScript.
   Cópia fiel de leitura_optica.py (layout_cartao v2, layout_normalizado e svg_cartao):
   o cartão criado no celular é lido igual no computador e vice-versa. */
(function (global) {
  'use strict';
  var W = 800, H = 1070, MARCA = 50, INSET = 18, C0 = 43, C1X = 757, C1Y = 1027;
  var FX0 = 112, FX1 = 688, FY0 = 30, FY1 = 56, NBITS = 20, NCHK = 5, NCEL = 26, LETRAS = 'ABCDEFGHIJ';
  function r2(x) { return Math.round(x * 100) / 100; }
  function r5(x) { return Math.round(x * 100000) / 100000; }
  function rotulos(q) { return (q[2] ? String(q[2]) : LETRAS.slice(0, q[1])); }
  function checksum(n) { var s = 11; for (var i = 0; i < NBITS; i++) if ((n >> i) & 1) s += (i + 1) * 7; return s % 32; }
  function bits(n) {
    var b = [1], i, c = checksum(n);
    for (i = 0; i < NBITS; i++) b.push((n >> (NBITS - 1 - i)) & 1);
    for (i = 0; i < NCHK; i++) b.push((c >> (NCHK - 1 - i)) & 1);
    return b;
  }

  function layout(questoes, numgrid) {
    var total = questoes.length, maxAlt = 0;
    questoes.forEach(function (q) { maxAlt = Math.max(maxAlt, rotulos(q).length); });
    if (!maxAlt) maxAlt = 5;
    var topo = 268, num = null;
    if (numgrid) {
      num = { linhas: [], rx: 17, ry: 17 };
      [292, 338].forEach(function (yy) { var l = []; for (var d = 0; d < 10; d++) l.push({ d: d, x: 172 + d * 58, y: yy }); num.linhas.push(l); });
      topo = 374;
    }
    var base = 975, ax0 = 52, ax1 = 748, cabY = topo + 22, linhasTop = topo + 40, melhor = null;
    for (var b = 1; b <= 6; b++) {
      var pb = total ? Math.ceil(total / b) : 1;
      if (b > 1 && (b - 1) * pb >= total) continue;
      var bw = (ax1 - ax0) / b, lw = b <= 2 ? 58 : (b <= 4 ? 46 : 40);
      var px = Math.min(62, (bw - lw - 8) / maxAlt), py = Math.min(60, (base - linhasTop) / Math.max(pb, 1));
      var r = Math.min(px * 0.42, py * 0.40, 19);
      if (r <= 0) continue;
      if (!melhor || r > melhor.r * 1.06) melhor = { r: r, b: b, pb: pb, bw: bw, lw: lw, px: px, py: py };
    }
    var m = melhor, blocos = [], itens = [];
    for (var bi = 0; bi < m.b; bi++) {
      var grupo = questoes.slice(bi * m.pb, (bi + 1) * m.pb);
      if (!grupo.length) continue;
      var bx = ax0 + bi * m.bw, maior = grupo.reduce(function (a, q) { return rotulos(q).length > rotulos(a).length ? q : a; }, grupo[0]);
      blocos.push({ x: bx, w: m.bw, letras: rotulos(maior) });
      grupo.forEach(function (q, ri) {
        var y = linhasTop + (ri + 0.5) * m.py, rot = rotulos(q);
        itens.push({ numero: q[0], x_num: bx + m.lw - 9, y: r2(y), sep: (ri + 1) % 5 === 0 && ri + 1 < grupo.length,
          bolhas: rot.split('').map(function (l, i) { return { letra: l, x: r2(bx + m.lw + (i + 0.5) * m.px), y: r2(y) }; }) });
      });
    }
    return { versao_layout: 2, rx: r2(m.r), ry: r2(m.r), pitch_x: r2(m.px), pitch_y: r2(m.py), cab_y: cabY, blocos: blocos,
             itens: itens, num: num, topo: topo, base: base, lw: m.lw, colunas: m.b, pequeno_demais: m.r < 11 };
  }

  function normalizado(lay) {
    var sx = 1 / (C1X - C0), sy = 1 / (C1Y - C0);
    var uv = function (x, y) { return { u: r5((x - C0) * sx), v: r5((y - C0) * sy) }; };
    var out = { versao_layout: 2, rx: r5(lay.rx * sx), ry: r5(lay.ry * sy), num: null,
      itens: lay.itens.map(function (it) { return { numero: it.numero, bolhas: it.bolhas.map(function (b) { var p = uv(b.x, b.y); p.letra = b.letra; return p; }) }; }) };
    if (lay.num) out.num = { rx: r5(lay.num.rx * sx), ry: r5(lay.num.ry * sy),
      linhas: lay.num.linhas.map(function (l) { return l.map(function (c) { var p = uv(c.x, c.y); p.d = c.d; return p; }); }) };
    return out;
  }

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function faixas(nums) {
    nums = nums.slice().sort(function (a, b) { return a - b; }); var p = [], i = 0;
    while (i < nums.length) { var j = i; while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++; p.push(i === j ? '' + nums[i] : nums[i] + '–' + nums[j]); i = j + 1; }
    return p.join(', ');
  }
  function f1(x) { return (Math.round(x * 10) / 10).toFixed(1); }

  function svg(lay, id, info) {
    info = info || {};
    var o = [];
    o.push('<svg class="cr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" font-family="Arial, Helvetica, sans-serif" data-leitura="' + id + '">');
    o.push('<rect x="1" y="1" width="' + (W - 2) + '" height="' + (H - 2) + '" rx="22" fill="#fff" stroke="#9aa1a9" stroke-width="2"/>');
    [[INSET, INSET], [W - INSET - MARCA, INSET], [INSET, H - INSET - MARCA], [W - INSET - MARCA, H - INSET - MARCA]].forEach(function (p) {
      o.push('<rect x="' + p[0] + '" y="' + p[1] + '" width="' + MARCA + '" height="' + MARCA + '" fill="#000"/>'); });
    var cw = (FX1 - FX0) / NCEL;
    bits(id).forEach(function (bit, i) { if (bit) o.push('<rect x="' + (FX0 + i * cw).toFixed(2) + '" y="' + FY0 + '" width="' + (cw + 0.6).toFixed(2) + '" height="' + (FY1 - FY0) + '" fill="#000"/>'); });
    o.push('<rect x="' + FX0 + '" y="' + FY0 + '" width="' + (FX1 - FX0) + '" height="' + (FY1 - FY0) + '" fill="none" stroke="#000" stroke-width="1.2"/>');
    o.push('<text x="400" y="74" text-anchor="middle" font-size="13" fill="#666" letter-spacing="1">LEITURA Nº ' + String(id).padStart(7, '0') + ' · NÃO RISQUE ESTA FAIXA</text>');
    var tx = 52;
    if (info.logo) { o.push('<image href="' + esc(info.logo) + '" x="50" y="90" width="104" height="66" preserveAspectRatio="xMinYMid meet"/>'); tx = 166; }
    o.push('<text x="' + tx + '" y="122" font-size="31" font-weight="700" letter-spacing="1">CARTÃO-RESPOSTA</text>');
    o.push('<text x="' + (tx + 1) + '" y="148" font-size="14.5" fill="#555" letter-spacing="0.8">LEITURA ÓPTICA · MARQUE COM CANETA</text>');
    o.push('<rect x="584" y="88" width="166" height="76" rx="10" fill="none" stroke="#111" stroke-width="2"/>');
    o.push('<text x="667" y="107" text-anchor="middle" font-size="13" fill="#555">CÓDIGO DA PROVA</text>');
    o.push('<text x="667" y="135" text-anchor="middle" font-size="24" font-weight="700" font-family="Courier New, monospace">' + esc(info.codigo || '—') + '</text>');
    var lv = 'VERSÃO ' + String(info.rotulo || '—').slice(0, 10) + ' · ' + (info.tipo_txt || '');
    o.push('<text x="667" y="156" text-anchor="middle" font-size="12" fill="#555"' + (lv.length > 20 ? ' textLength="150" lengthAdjust="spacingAndGlyphs"' : '') + '>' + esc(lv) + '</text>');
    var nome = String(info.aluno || '').toUpperCase();
    o.push('<rect x="50" y="176" width="498" height="54" rx="8" fill="none" stroke="#9aa1a9" stroke-width="2"/><text x="60" y="193" font-size="12" fill="#666">NOME DO ESTUDANTE</text>');
    if (nome) o.push('<text x="60" y="220" font-size="' + (nome.length <= 34 ? 22 : Math.max(14, Math.floor(22 * 34 / nome.length))) + '" font-weight="700">' + esc(nome) + '</text>');
    o.push('<rect x="556" y="176" width="76" height="54" rx="8" fill="none" stroke="#9aa1a9" stroke-width="2"/><text x="566" y="193" font-size="12" fill="#666">Nº</text>');
    if (info.numero) o.push('<text x="594" y="222" text-anchor="middle" font-size="24" font-weight="700">' + esc(info.numero) + '</text>');
    o.push('<rect x="640" y="176" width="110" height="54" rx="8" fill="none" stroke="#9aa1a9" stroke-width="2"/><text x="650" y="193" font-size="12" fill="#666">TURMA</text>');
    if (info.turma) o.push('<text x="695" y="222" text-anchor="middle" font-size="22" font-weight="700">' + esc(info.turma) + '</text>');
    o.push('<text x="52" y="254" font-size="13.5" fill="#333"><tspan font-weight="700">Preencha toda a bolha</tspan>, sem ultrapassar. Uma marcação por questão.</text>');
    o.push('<text x="566" y="254" font-size="12.5" fill="#555">Certo</text><circle cx="616" cy="249" r="11" fill="#111"/>');
    o.push('<text x="642" y="254" font-size="12.5" fill="#555">Errado</text><circle cx="726" cy="249" r="11" fill="none" stroke="#555" stroke-width="1.6"/><text x="726" y="254" text-anchor="middle" font-size="13" fill="#333">✕</text>');
    if (lay.num) {
      o.push('<text x="52" y="271" font-size="11.5" font-weight="700" fill="#333">Nº DA CHAMADA</text>');
      ['DEZENA', 'UNIDADE'].forEach(function (nl, li) {
        var linha = lay.num.linhas[li], yy = linha[0].y;
        o.push('<text x="52" y="' + (yy + 5) + '" font-size="13" fill="#555">' + nl + '</text>');
        linha.forEach(function (c) { o.push('<ellipse cx="' + c.x + '" cy="' + yy + '" rx="' + lay.num.rx + '" ry="' + lay.num.ry + '" fill="#fff" stroke="#555" stroke-width="1.6"/><text x="' + c.x + '" y="' + (yy + 5) + '" text-anchor="middle" font-size="14" fill="#a3a9b0">' + c.d + '</text>'); });
      });
      o.push('<line x1="52" x2="748" y1="' + (lay.topo - 12) + '" y2="' + (lay.topo - 12) + '" stroke="#9aa1a9" stroke-width="1.5" stroke-dasharray="6 5"/>');
    }
    var fsL = Math.max(8, Math.min(17, lay.ry * 1.05)), fsN = Math.max(12, Math.min(22, lay.pitch_y * 0.5));
    lay.blocos.forEach(function (bl) { bl.letras.split('').forEach(function (l, i) {
      o.push('<text x="' + f1(bl.x + lay.lw + (i + 0.5) * lay.pitch_x) + '" y="' + lay.cab_y + '" text-anchor="middle" font-size="' + f1(Math.max(13, fsL + 2)) + '" font-weight="700" fill="#333">' + l + '</text>'); }); });
    lay.itens.forEach(function (it) {
      o.push('<text x="' + f1(it.x_num) + '" y="' + f1(it.y + fsN * 0.36) + '" text-anchor="end" font-size="' + f1(fsN) + '" font-weight="700" font-family="Courier New, monospace">' + String(it.numero).padStart(2, '0') + '</text>');
      it.bolhas.forEach(function (b) { o.push('<ellipse cx="' + b.x + '" cy="' + b.y + '" rx="' + lay.rx + '" ry="' + lay.ry + '" fill="#fff" stroke="#555" stroke-width="1.6"/><text x="' + b.x + '" y="' + f1(b.y + fsL * 0.36) + '" text-anchor="middle" font-size="' + f1(fsL) + '" fill="#a3a9b0">' + b.letra + '</text>'); });
      if (it.sep) { var yy = it.y + lay.pitch_y / 2, bl = lay.blocos.filter(function (b) { return b.x <= it.x_num && it.x_num <= b.x + b.w; })[0];
        o.push('<line x1="' + f1(bl.x + 8) + '" x2="' + f1(bl.x + bl.w - 8) + '" y1="' + f1(yy) + '" y2="' + f1(yy) + '" stroke="#c3c8ce" stroke-width="1.2" stroke-dasharray="4 4"/>'); }
    });
    var disc = info.discursivas || [], tot = lay.itens.length;
    var rod = disc.length ? tot + ' objetivas · questões ' + faixas(disc) + ': discursivas, responda na prova · não dobre o cartão' : tot + ' questões objetivas · não dobre nem amasse · não escreva nos quadrados pretos';
    o.push('<text x="400" y="1006" text-anchor="middle" font-size="13" fill="#555">' + esc(rod) + '</text>');
    o.push('<text x="400" y="1036" text-anchor="middle" font-size="12" fill="#888">Assinatura: ______________________________________</text></svg>');
    return o.join('');
  }

  global.Cartao = { layout: layout, normalizado: normalizado, svg: svg, rotulos: rotulos, faixas: faixas };
})(typeof window !== 'undefined' ? window : this);
