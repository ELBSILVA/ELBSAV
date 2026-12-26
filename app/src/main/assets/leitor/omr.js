/* Central de Avaliações — leitor óptico do cartão-resposta (formato próprio).
   Roda no navegador do computador, no celular e dentro do APK, sem internet.
   Etapas: tons de cinza -> marcadores dos cantos -> homografia -> código de leitura -> bolhas. */
(function (global) {
  'use strict';

  // Geometria do cartão (unidades de 0,1 mm) — igual a leitura_optica.py
  var W = 800, H = 1070, C0x = 43, C0y = 43, C1x = 757, C1y = 1027;
  var FX0 = 112, FX1 = 688, FY0 = 30, FY1 = 56, NBITS = 20, NCHK = 5, NCEL = 1 + NBITS + NCHK;
  function cu(x) { return (x - C0x) / (C1x - C0x); }
  function cv(y) { return (y - C0y) / (C1y - C0y); }

  function checksum(n) {
    var s = 11;
    for (var i = 0; i < NBITS; i++) if ((n >> i) & 1) s += (i + 1) * 7;
    return s % 32;
  }

  // ---------- imagem -> tons de cinza ----------
  function paraCinza(fonte, maxLado) {
    var w0 = fonte.videoWidth || fonte.naturalWidth || fonte.width;
    var h0 = fonte.videoHeight || fonte.naturalHeight || fonte.height;
    var k = Math.min(1, maxLado / Math.max(w0, h0));
    var w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    var cv_ = document.createElement('canvas'); cv_.width = w; cv_.height = h;
    var cx = cv_.getContext('2d', { willReadFrequently: true });
    cx.drawImage(fonte, 0, 0, w, h);
    var d = cx.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    return { g: g, w: w, h: h, canvas: cv_, escala: k };
  }

  function reduzir(img, maxLado) {
    var k = Math.min(1, maxLado / Math.max(img.w, img.h));
    if (k >= 1) return { g: img.g, w: img.w, h: img.h, k: 1 };
    var w = Math.round(img.w * k), h = Math.round(img.h * k), g = new Uint8Array(w * h), f = 1 / k;
    for (var y = 0; y < h; y++) {
      var sy = Math.min(img.h - 1, Math.floor(y * f));
      for (var x = 0; x < w; x++) g[y * w + x] = img.g[sy * img.w + Math.min(img.w - 1, Math.floor(x * f))];
    }
    return { g: g, w: w, h: h, k: k };
  }

  // ---------- binarização adaptativa (média local por imagem integral) ----------
  function binarizar(im, fator) {
    fator = fator || 0.72;
    var w = im.w, h = im.h, g = im.g, I = new Float64Array((w + 1) * (h + 1));
    for (var y = 0; y < h; y++) {
      var s = 0;
      for (var x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; }
    }
    var r = Math.max(8, Math.round(Math.max(w, h) / 16)), b = new Uint8Array(w * h);
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        var soma = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        var media = soma / ((x1 - x0) * (y1 - y0));
        b[y * w + x] = (g[y * w + x] < media * fator && g[y * w + x] < 150) ? 1 : 0;
      }
    }
    return b;
  }

  // ---------- componentes conectados ----------
  function componentes(b, w, h) {
    var rot = new Int32Array(w * h), pilha = new Int32Array(w * h), lista = [], id = 0;
    for (var p = 0; p < w * h; p++) {
      if (!b[p] || rot[p]) continue;
      id++; var topo = 0; pilha[topo++] = p; rot[p] = id;
      var n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, minx = w, miny = h, maxx = 0, maxy = 0;
      while (topo) {
        var q = pilha[--topo], qx = q % w, qy = (q - qx) / w;
        n++; sx += qx; sy += qy; sxx += qx * qx; syy += qy * qy; sxy += qx * qy;
        if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
        if (qx > 0 && b[q - 1] && !rot[q - 1]) { rot[q - 1] = id; pilha[topo++] = q - 1; }
        if (qx < w - 1 && b[q + 1] && !rot[q + 1]) { rot[q + 1] = id; pilha[topo++] = q + 1; }
        if (qy > 0 && b[q - w] && !rot[q - w]) { rot[q - w] = id; pilha[topo++] = q - w; }
        if (qy < h - 1 && b[q + w] && !rot[q + w]) { rot[q + w] = id; pilha[topo++] = q + w; }
      }
      var bw = maxx - minx + 1, bh = maxy - miny + 1;
      if (n >= 30) {
        var mx = sx / n, my = sy / n, a = sxx / n - mx * mx, c = syy / n - my * my, bb = sxy / n - mx * my;
        var t = (a + c) / 2, dd = Math.sqrt(Math.max(0, (a - c) * (a - c) / 4 + bb * bb)), l1 = t + dd, l2 = Math.max(1e-6, t - dd);
        // quadrado cheio: alongamento ~1 e compacidade ~1 (independe da rotação)
        lista.push({ n: n, x: mx, y: my, bw: bw, bh: bh, fill: n / (bw * bh), along: Math.sqrt(l1 / l2), comp: n / (12 * Math.sqrt(l1 * l2)) });
      }
    }
    return lista;
  }

  // ---------- homografia (u,v) -> (x,y) a partir de 4 pares ----------
  function resolver(A, bb) {
    var n = bb.length, M = A.map(function (l, i) { return l.concat([bb[i]]); });
    for (var c = 0; c < n; c++) {
      var piv = c;
      for (var l = c + 1; l < n; l++) if (Math.abs(M[l][c]) > Math.abs(M[piv][c])) piv = l;
      var t = M[c]; M[c] = M[piv]; M[piv] = t;
      if (Math.abs(M[c][c]) < 1e-12) return null;
      for (l = 0; l < n; l++) if (l !== c) {
        var f = M[l][c] / M[c][c];
        for (var k = c; k <= n; k++) M[l][k] -= f * M[c][k];
      }
    }
    return M.map(function (l, i) { return l[n] / l[i]; });
  }
  function homografia(src, dst) {
    var A = [], bb = [];
    for (var i = 0; i < 4; i++) {
      var u = src[i][0], v = src[i][1], x = dst[i][0], y = dst[i][1];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); bb.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); bb.push(y);
    }
    var h = resolver(A, bb);
    return h ? h.concat([1]) : null;
  }
  function aplicar(Hm, u, v) {
    var z = Hm[6] * u + Hm[7] * v + 1;
    return [(Hm[0] * u + Hm[1] * v + Hm[2]) / z, (Hm[3] * u + Hm[4] * v + Hm[5]) / z];
  }

  // ---------- amostragem ----------
  function px(img, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) return 255;
    return img.g[y * img.w + x];
  }
  function mediaRet(img, Hm, u, v, du, dv) {
    var s = 0, n = 0;
    for (var a = -1; a <= 1; a += 0.5) for (var b = -1; b <= 1; b += 0.5) {
      var p = aplicar(Hm, u + a * du, v + b * dv); s += px(img, p[0], p[1]); n++;
    }
    return s / n;
  }

  // ---------- localizar o cartão ----------
  function localizar(cinza, fator) {
    var im = reduzir(cinza, 720), b = binarizar(im, fator), comps = componentes(b, im.w, im.h);
    var minLado = Math.min(im.w, im.h);
    var cand = comps.filter(function (c) {
      return c.along < 1.38 && c.comp > 0.86 && c.comp < 1.12 && c.fill > 0.55 && c.bw >= minLado * 0.012 && c.bw < minLado * 0.2;
    }).sort(function (a, b) { return b.n - a.n; }).slice(0, 14);
    if (global.OMR_DEBUG) global.OMR_DEBUG.cand = cand.map(function (c) { return [Math.round(c.x), Math.round(c.y), c.n, c.bw, c.bh, Math.round(c.fill * 100) / 100]; });
    if (cand.length < 4) return { ok: false, erro: 'Não encontrei os 4 quadrados pretos dos cantos. Enquadre o cartão inteiro.' };
    var melhor = null;
    for (var a = 0; a < cand.length; a++) for (var b2 = a + 1; b2 < cand.length; b2++)
      for (var c = b2 + 1; c < cand.length; c++) for (var d = c + 1; d < cand.length; d++) {
        var q = [cand[a], cand[b2], cand[c], cand[d]];
        var ns = q.map(function (o) { return o.n; });
        var rArea = Math.max.apply(null, ns) / Math.min.apply(null, ns);
        if (rArea > 3.2) { if (global.OMR_DEBUG) global.OMR_DEBUG.r = (global.OMR_DEBUG.r || 0) + 1; continue; }
        var mx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, my = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
        q.sort(function (p1, p2) { return Math.atan2(p1.y - my, p1.x - mx) - Math.atan2(p2.y - my, p2.x - mx); });
        var L = [];
        for (var i = 0; i < 4; i++) { var p = q[i], r = q[(i + 1) % 4]; L.push(Math.hypot(r.x - p.x, r.y - p.y)); }
        var curto = Math.min((L[0] + L[2]) / 2, (L[1] + L[3]) / 2), longo = Math.max((L[0] + L[2]) / 2, (L[1] + L[3]) / 2);
        var asp = longo / curto;
        if (asp < 1.05 || asp > 2.0) { if (global.OMR_DEBUG && rArea < 1.6) global.OMR_DEBUG.asp = asp; continue; }
        if (Math.max(L[0], L[2]) / Math.min(L[0], L[2]) > 1.9 || Math.max(L[1], L[3]) / Math.min(L[1], L[3]) > 1.9) continue;
        // o marcador tem que ser pequeno em relação ao cartão (5 mm em 71 mm)
        var lado = Math.sqrt((ns[0] + ns[1] + ns[2] + ns[3]) / 4);
        var rel = lado / curto;
        if (rel < 0.035 || rel > 0.13) { if (global.OMR_DEBUG && rArea < 1.6) global.OMR_DEBUG.rel = rel; continue; }
        var area = curto * longo;
        var nota = area * (1 - Math.abs(asp - 1.378) * 0.8) / rArea;
        if (!melhor || nota > melhor.nota) melhor = { nota: nota, q: q.map(function (o) { return [o.x / im.k, o.y / im.k]; }) };
      }
    if (!melhor) return { ok: false, erro: 'Os quadrados dos cantos não formam um cartão. Afaste um pouco o celular e evite sombras.' };
    return { ok: true, pontos: melhor.q };
  }

  // tenta as 4 rotações possíveis e decodifica a faixa
  function orientarELerCodigo(cinza, pts) {
    var cel = (FX1 - FX0) / NCEL, alvo = [[0, 0], [1, 0], [1, 1], [0, 1]], tentativas = [];
    for (var rot = 0; rot < 4; rot++) {
      var dst = [pts[rot % 4], pts[(rot + 1) % 4], pts[(rot + 2) % 4], pts[(rot + 3) % 4]];
      var Hm = homografia(alvo, dst);
      if (!Hm) continue;
      var vals = [];
      for (var i = 0; i < NCEL; i++) {
        var x = FX0 + (i + 0.5) * cel, y = (FY0 + FY1) / 2;
        vals.push(mediaRet(cinza, Hm, cu(x), cv(y), (cel * 0.22) / (C1x - C0x), ((FY1 - FY0) * 0.25) / (C1y - C0y)));
      }
      var mn = Math.min.apply(null, vals), mxv = Math.max.apply(null, vals);
      if (mxv - mn < 35) continue;
      var lim = (mn + mxv) / 2, bits = vals.map(function (v) { return v < lim ? 1 : 0; });
      if (!bits[0]) continue;
      var id = 0, chk = 0;
      for (i = 0; i < NBITS; i++) id = id * 2 + bits[1 + i];
      for (i = 0; i < NCHK; i++) chk = chk * 2 + bits[1 + NBITS + i];
      var conf = Math.min.apply(null, vals.map(function (v) { return Math.abs(v - lim); })) / (mxv - mn);
      if (id > 0 && checksum(id) === chk) tentativas.push({ H: Hm, id: id, conf: conf, rot: rot });
    }
    if (!tentativas.length) return null;
    tentativas.sort(function (a, b) { return b.conf - a.conf; });
    return tentativas[0];
  }

  // ---------- bolhas ----------
  function escuridao(cinza, Hm, u, v, ru, rv) {
    // interior (55% do raio, sem contar a borda) e anel de papel em volta (125%–145%)
    var s = 0, n = 0, anel = [];
    for (var a = -1; a <= 1.0001; a += 0.25) for (var b = -1; b <= 1.0001; b += 0.25) {
      if (a * a + b * b > 1) continue;
      var p = aplicar(Hm, u + a * ru * 0.55, v + b * rv * 0.55); s += px(cinza, p[0], p[1]); n++;
    }
    for (var t = 0; t < 24; t++) {
      var ang = t / 24 * Math.PI * 2, k = 1.25 + (t % 2) * 0.2;
      var kv = (rv * 984 < ru * 714 * 0.85) ? 1.3 : 1.0;   // bolha oval (cartões antigos) x redonda
      var q = aplicar(Hm, u + Math.cos(ang) * ru * k, v + Math.sin(ang) * rv * k * kv);
      anel.push(px(cinza, q[0], q[1]));
    }
    anel.sort(function (x, y) { return x - y; });
    var papel = Math.max(60, anel[Math.floor(anel.length * 0.7)]);
    var m = s / n;
    return Math.max(0, Math.min(1, 1 - m / papel));
  }

  function classificar(vals, base) {
    var ord = vals.map(function (v, i) { return { v: v - base, i: i }; }).sort(function (a, b) { return b.v - a.v; });
    var t = ord[0], s = ord[1] || { v: 0 };
    if (t.v < 0.14) return { tipo: 'branco', i: -1 };
    if (t.v >= 0.28 && s.v < 0.16) return { tipo: 'unica', i: t.i };
    if (s.v >= 0.28) return { tipo: 'multipla', i: t.i, j: s.i };
    return { tipo: 'incerta', i: t.i, j: s.v >= 0.14 ? s.i : -1 };
  }

  function lerBolhas(cinza, Hm, layout) {
    var ru = layout.rx, rv = layout.ry, todas = [], itens = [];
    layout.itens.forEach(function (it) {
      var vals = it.bolhas.map(function (b) { return escuridao(cinza, Hm, b.u, b.v, ru, rv); });
      todas = todas.concat(vals); itens.push({ numero: it.numero, vals: vals, letras: it.bolhas.map(function (b) { return b.letra; }) });
    });
    var ord = todas.slice().sort(function (a, b) { return a - b; });
    var base = ord[Math.floor(ord.length * 0.3)] || 0;
    var saida = itens.map(function (it) {
      var c = classificar(it.vals, base);
      return { numero: it.numero, vals: it.vals.map(function (v) { return Math.round(v * 100) / 100; }), letras: it.letras,
               tipo: c.tipo, letra: c.tipo === 'unica' ? it.letras[c.i] : (c.tipo === 'branco' ? '-' : ''),
               candidata: c.i >= 0 ? it.letras[c.i] : '', segunda: (c.j != null && c.j >= 0) ? it.letras[c.j] : '' };
    });
    var numero = null, numInfo = null;
    if (layout.num) {
      var digs = layout.num.linhas.map(function (linha) {
        var vals = linha.map(function (c) { return escuridao(cinza, Hm, c.u, c.v, layout.num.rx, layout.num.ry); });
        var c = classificar(vals, base);
        return { tipo: c.tipo, d: c.tipo === 'unica' ? c.i : null, vals: vals };
      });
      numInfo = digs;
      if (digs[0].d != null && digs[1].d != null) numero = digs[0].d * 10 + digs[1].d;
      else if (digs[0].tipo === 'branco' && digs[1].d != null) numero = digs[1].d;
    }
    return { itens: saida, base: base, numero: numero, numInfo: numInfo };
  }

  // imagem do cartão "endireitado", para a revisão
  function retificar(cinza, Hm, largura) {
    var lw = largura || 420, lh = Math.round(lw * H / W);
    var c = document.createElement('canvas'); c.width = lw; c.height = lh;
    var cx = c.getContext('2d'), id = cx.createImageData(lw, lh), d = id.data;
    for (var y = 0; y < lh; y++) for (var x = 0; x < lw; x++) {
      var p = aplicar(Hm, cu(x * W / lw), cv(y * H / lh)), g = px(cinza, p[0], p[1]), k = (y * lw + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = g; d[k + 3] = 255;
    }
    cx.putImageData(id, 0, 0);
    return c;
  }

  // ---------- etapa 1: achar cartão e código (rápido; usado também no vídeo) ----------
  function detectar(fonte, maxLado) {
    var cinza = paraCinza(fonte, maxLado || 1600), ultimo = null;
    // 1ª tentativa normal; depois mais rígida (separa o quadrado preto de uma mesa escura encostada no cartão)
    var fatores = [0.72, 0.5, 0.36];
    for (var i = 0; i < fatores.length; i++) {
      var loc = localizar(cinza, fatores[i]);
      if (!loc.ok) { ultimo = ultimo || { ok: false, erro: loc.erro, cinza: cinza }; continue; }
      var o = orientarELerCodigo(cinza, loc.pontos);
      if (o) return { ok: true, id: o.id, H: o.H, cinza: cinza, pontos: loc.pontos, conf: o.conf };
      ultimo = { ok: false, erro: 'Achei o cartão, mas não consegui ler o código de leitura (faixa preta de cima). Evite reflexo e sombra; deixe uma borda branca em volta do cartão.', cinza: cinza, pontos: loc.pontos };
    }
    return ultimo;
  }

  global.OMR = {
    detectar: detectar, lerBolhas: lerBolhas, retificar: retificar, checksum: checksum,
    geometria: { W: W, H: H, cu: cu, cv: cv }
  };
})(typeof window !== 'undefined' ? window : this);
