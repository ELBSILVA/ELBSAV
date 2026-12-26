/* ELBS — app completo de avaliações com cartão-resposta (funciona sozinho no celular e sincroniza com o PC). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var NO_APP = !!window.AndroidLeitor;
  var NO_PC = /^https?:$/.test(location.protocol) && !NO_APP && location.pathname.indexOf('/leitor') === 0;
  var LETRAS = 'ABCDEFGHIJ';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function agoraISO() { return new Date().toISOString(); }
  function agoraBR() { return new Date().toLocaleString('pt-BR'); }
  function rnd(n) { var s = '', A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; for (var i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }
  function norm(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase(); }
  function nomeLimpo(t) { return String(t || '').replace(/["'{}\\]/g, '').replace(/\s+/g, ' ').trim().toUpperCase(); }
  function n2(x) { return String(x == null ? '' : x).padStart(2, '0'); }
  function fmt(x, c) { if (x == null || isNaN(x)) return '–'; return Number(x).toFixed(c == null ? 2 : c).replace('.', ','); }

  // ================================================================ banco local
  var DB;
  function novoDB() {
    return { versao: 1, tag: Math.floor(Math.random() * 32), seq: 0, turmas: {}, alunos: [], provas: {}, cartoesPC: {},
             correcoes: {}, servidor: '', pin: '', ultimaSync: null, hist: [] };
  }
  function carregar() {
    try { DB = JSON.parse(localStorage.getItem('elbs_db') || 'null'); } catch (e) { DB = null; }
    if (!DB || DB.versao !== 1) DB = novoDB();
    ['turmas', 'provas', 'cartoesPC', 'correcoes'].forEach(function (k) { DB[k] = DB[k] || {}; });
    DB.alunos = DB.alunos || []; DB.hist = DB.hist || [];
    // migra a configuração do leitor antigo
    try { if (!DB.servidor) DB.servidor = JSON.parse(localStorage.getItem('omr_servidor') || '""') || ''; if (!DB.pin) DB.pin = JSON.parse(localStorage.getItem('omr_pin') || '""') || ''; } catch (e) { }
  }
  function salvar() {
    try { localStorage.setItem('elbs_db', JSON.stringify(DB)); }
    catch (e) { aviso('⚠ A memória do aparelho está cheia. Sincronize com o PC e apague provas antigas.'); }
    contadores();
  }
  function novoCartaoId() {
    DB.seq = (DB.seq || 0) + 1;
    if (DB.seq >= 16384) { DB.seq = 1; DB.tag = (DB.tag + 1) % 32; }
    return 524288 + DB.tag * 16384 + DB.seq;     // faixa dos cartões criados no celular (não colide com o PC)
  }

  // ================================================================ cadastros
  function turmasOrd() { return Object.keys(DB.turmas).sort(function (a, b) { return a.localeCompare(b, 'pt-BR', { numeric: true }); }); }
  function alunosDaTurma(t, comRetirados) {
    var n = 0;
    return DB.alunos.filter(function (a) { return a.turma === t && !a.excluido; }).map(function (a) {
      var x = Object.assign({}, a); if (a.ativo !== false) x.numero = ++n; return x;
    }).filter(function (a) { return comRetirados || a.ativo !== false; });
  }
  function rotulosQ(q, nPadrao) {
    if (q.rotulos) return q.rotulos;
    var n = (q.alternativas && q.alternativas.length) || q.nalt || nPadrao || 5;
    return LETRAS.slice(0, Math.max(2, Math.min(10, n)));
  }
  function versaoDe(prova, v) {
    var dv = prova.versoes[v] || {};
    return { aluno: dv.aluno, numero: dv.numero, turma: dv.turma, adaptada: dv.adaptada,
             questoes: dv.questoes || prova.questoes || [], gabarito: dv.gabarito || prova.gabarito || {}, cartao: dv.cartao };
  }

  // ================================================================ notas (mesma regra do computador)
  function calcular(prova, v, reg) {
    var vv = versaoDe(prova, v), anul = prova.anuladas || [], ac = 0, er = 0, br = 0, an = 0, pend = [];
    vv.questoes.forEach(function (q) {
      var k = String(q.numero);
      if (anul.indexOf(Number(q.numero)) >= 0) { an++; return; }
      if ((q.tipo || 'objetiva') === 'objetiva' && vv.gabarito[k]) {
        var m = String((reg.respostas || {})[k] || '').toUpperCase();
        if (!m || m === '-') br++; else if (m === vv.gabarito[k]) ac++; else er++;
      } else {
        var s = (reg.discursivas || {})[k];
        if (s === 'acertou') ac++; else if (s === 'errou') er++; else { br++; pend.push(Number(q.numero)); }
      }
    });
    var total = vv.questoes.length;
    return { acertos: ac, erros: er, brancos: br, anuladas: an, nota: ac + an, total: total, nota10: total ? Math.round((ac + an) * 1000 / total) / 100 : 0, pendentes: pend };
  }
  function regDe(codigo, v) { return ((DB.correcoes[codigo] || {})[v]) || null; }

  // ================================================================ cartões
  function cartaoParams(prova, v, semNome) {
    var vv = versaoDe(prova, semNome ? Object.keys(prova.versoes)[0] : v);
    var q = [];
    vv.questoes.forEach(function (x) {
      if ((x.tipo || 'objetiva') !== 'objetiva' || !vv.gabarito[String(x.numero)]) return;
      var rot = rotulosQ(x, prova.nalt);
      q.push(rot === 'VF' || rot === 'SN' ? [Number(x.numero), 2, rot] : [Number(x.numero), rot.length]);
    });
    var disc = vv.questoes.filter(function (x) { return (x.tipo || 'objetiva') !== 'objetiva' || !vv.gabarito[String(x.numero)]; }).map(function (x) { return Number(x.numero); });
    return { q: q, disc: disc, vv: vv };
  }
  // dados do cartão no mesmo formato da API do computador
  function cartaoDados(id) {
    id = Number(id);
    var pc = DB.cartoesPC[String(id)];
    var achado = null;
    Object.keys(DB.provas).some(function (c) {
      var p = DB.provas[c];
      if (p.origem !== 'app') return false;
      if (p.cartaoBranco === id) { achado = { prova: p, v: null }; return true; }
      return Object.keys(p.versoes).some(function (v) { if (p.versoes[v].cartao === id) { achado = { prova: p, v: v }; return true; } });
    });
    if (!achado) return pc || null;
    var p = achado.prova, semNome = achado.v == null, cp = cartaoParams(p, achado.v, semNome);
    var lay = Cartao.normalizado(Cartao.layout(cp.q, semNome));
    var d = { ok: true, id: id, codigo: p.codigo, versao: achado.v, turma: p.turma, sem_nome: semNome, avulso: false, layout: lay,
              gabarito: cp.vv.gabarito, anuladas: p.anuladas || [], discursivas: cp.disc, total_questoes: cp.vv.questoes.length,
              disciplina: p.titulo, aluno: semNome ? '' : cp.vv.aluno, numero_chamada: semNome ? null : cp.vv.numero, origem: 'app' };
    if (semNome) {
      d.alunos_turma = Object.keys(p.versoes).map(function (v) { return { versao: v, aluno: p.versoes[v].aluno, numero: p.versoes[v].numero }; });
      d.ja_corrigidos = Object.keys(DB.correcoes[p.codigo] || {});
    } else {
      var r = regDe(p.codigo, achado.v); if (r) d.ja_corrigido = { data: r.quandoBR, nota: r.nota };
    }
    return d;
  }
  function svgDoCartao(prova, v, semNome) {
    var cp = cartaoParams(prova, v, semNome), vv = cp.vv;
    var id = semNome ? prova.cartaoBranco : (prova.versoes[v].cartao || (prova.origem !== 'app' ? null : null));
    if (!id) return '';
    return Cartao.svg(Cartao.layout(cp.q, semNome), id, {
      codigo: prova.codigo, rotulo: semNome ? 'ÚNICA' : (prova.versoes[v].rotulo || 'ÚNICA'), tipo_txt: vv.adaptada ? 'ADAPTADA' : 'REGULAR',
      aluno: semNome ? '' : vv.aluno, numero: semNome ? '' : n2(vv.numero), turma: prova.turma, discursivas: cp.disc, logo: 'logo_iema.png' });
  }

  // ================================================================ interface básica
  var toastT;
  function aviso(t) {
    var el = $('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.style.cssText = 'position:fixed;left:50%;bottom:calc(22px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#0c2f52;color:#fff;padding:12px 16px;border-radius:12px;font-weight:700;z-index:60;max-width:92vw;box-shadow:0 10px 30px #0005;text-align:center'; document.body.appendChild(el); }
    el.textContent = t; el.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(function () { el.style.display = 'none'; }, 3800);
  }
  function perguntar(titulo, html, cb, rotSim, rotNao) {
    $('mdTitulo').textContent = titulo; $('mdTexto').innerHTML = html; $('modal').classList.remove('oculto');
    $('mdSim').textContent = rotSim || 'OK'; $('mdNao').textContent = rotNao || 'Cancelar';
    $('mdSim').onclick = function () { var r = cb(true); if (r !== false) $('modal').classList.add('oculto'); };
    $('mdNao').onclick = function () { $('modal').classList.add('oculto'); cb(false); };
    var inp = $('mdTexto').querySelector('input,select'); if (inp) setTimeout(function () { inp.focus(); }, 50);
  }
  function chip(txt, cls) { var c = $('chip'); c.textContent = txt; c.className = 'badge ' + (cls || ''); }
  function contadores() {
    var pend = pendentesSync();
    var n = pend.correcoes.length + pend.alunos.length + pend.provas.length + pend.removidos.length;
    $('ctSync').textContent = n; $('ctSync').classList.toggle('oculto', !n);
    var h = DB.hist.filter(function (x) { return x.status !== 'ok'; }).length;
    $('ctPend').textContent = h; $('ctPend').classList.toggle('oculto', !h);
  }

  // ================================================================ navegação
  var titulos = { inicio: 'Início', provas: 'Provas', prova: 'Prova', novaProva: 'Nova prova', ler: 'Ler cartões', historico: 'Leituras', turmas: 'Turmas e alunos', sync: 'Sincronizar com o PC', ajuda: 'Como usar', corrigir: 'Correção manual' };
  var atual = { view: 'inicio', arg: null };
  function ir(view, arg) {
    atual = { view: view, arg: arg };
    [].forEach.call(document.querySelectorAll('.nav-link[data-view]'), function (b) { b.classList.toggle('active', b.dataset.view === (view === 'prova' || view === 'novaProva' || view === 'corrigir' ? 'provas' : view)); });
    $('tituloTopo').textContent = titulos[view] || 'ELBS'; $('app').classList.remove('menu-aberto');
    var f = VIEWS[view]; $('main').innerHTML = ''; if (f) f(arg); window.scrollTo(0, 0);
  }
  [].forEach.call(document.querySelectorAll('.nav-link[data-view]'), function (b) { b.onclick = function () { ir(b.dataset.view); }; });
  $('menuToggle').onclick = function () { $('app').classList.toggle('menu-aberto'); };
  $('overlayMenu').onclick = function () { $('app').classList.remove('menu-aberto'); };
  function h(html) { var d = document.createElement('div'); d.innerHTML = html; $('main').appendChild(d); return d; }
  function cab(t, sub, acoes) { return '<div class="page-head"><div><h1>' + t + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>' + (acoes ? '<div class="linha">' + acoes + '</div>' : '') + '</div>'; }

  var VIEWS = {};

  // ---------------------------------------------------------------- INÍCIO
  VIEWS.inicio = function () {
    var nAl = DB.alunos.filter(function (a) { return a.ativo !== false && !a.excluido; }).length;
    var provas = Object.values(DB.provas), nCor = 0;
    Object.keys(DB.correcoes).forEach(function (c) { nCor += Object.keys(DB.correcoes[c]).length; });
    var pend = pendentesSync(), np = pend.correcoes.length + pend.alunos.length + pend.provas.length + pend.removidos.length;
    var d = h(cab('Olá, professor(a)!', 'Crie a prova, imprima os cartões, corrija pela câmera e veja as notas — tudo aqui no celular.') +
      '<div class="kpi4"><div class="card"><b>' + turmasOrd().length + '</b><small>Turmas</small></div><div class="card"><b>' + nAl + '</b><small>Alunos</small></div>' +
      '<div class="card"><b>' + provas.length + '</b><small>Provas</small></div><div class="card"><b>' + nCor + '</b><small>Correções</small></div></div>' +
      '<div class="kpis" style="margin-bottom:16px">' +
      '<button class="acao-grande prim" id="iNova"><span class="ico">＋</span><span><b>Nova prova</b><span>Gabarito por partes e cartões</span></span></button>' +
      '<button class="acao-grande" id="iLer"><span class="ico">📷</span><span><b>Ler cartões</b><span>Corrige pela câmera</span></span></button></div>' +
      '<div class="card"><h2 class="section-title">Computador</h2><p class="mini" style="margin:0 0 10px">' +
      (DB.ultimaSync ? 'Última sincronização: <b>' + esc(DB.ultimaSync) + '</b>.' : 'Ainda não sincronizado com o computador.') +
      (np ? ' <b>' + np + '</b> alteração(ões) esperando para ir ao PC.' : '') + '</p><button class="btn sec" id="iSync">🔄 Sincronizar agora</button></div>' +
      '<div class="card"><h2 class="section-title">Provas recentes</h2><div class="lista" id="iProvas"></div></div>');
    $('iNova').onclick = function () { ir('novaProva'); }; $('iLer').onclick = function () { ir('ler'); }; $('iSync').onclick = function () { ir('sync'); };
    listaProvas($('iProvas'), 4);
  };

  // ---------------------------------------------------------------- TURMAS E ALUNOS
  VIEWS.turmas = function (sel) {
    var ts = turmasOrd(); sel = sel || ts[0];
    var d = h(cab('Turmas e alunos', 'O Nº de cada aluno é a ordem dele na turma, igual ao computador.', '<button class="btn" id="tNova">＋ Nova turma</button>') +
      '<div class="card"><div class="chips" id="tChips"></div></div><div id="tCorpo"></div>');
    $('tNova').onclick = function () {
      perguntar('Nova turma', '<div class="field"><label>Código da turma</label><input id="ntCod" placeholder="ex.: 101" maxlength="12"></div><div class="field" style="margin-top:10px"><label>Curso (opcional)</label><input id="ntCurso" placeholder="ex.: Técnico em Informática"></div>', function (ok) {
        if (!ok) return; var c = nomeLimpo($('ntCod').value); if (!c) { aviso('Informe o código.'); return false; }
        if (!DB.turmas[c]) DB.turmas[c] = { curso: nomeLimpo($('ntCurso').value), origem: 'app', sync: false };
        salvar(); ir('turmas', c);
      }, 'Criar');
    };
    var cc = $('tChips');
    if (!ts.length) cc.innerHTML = '<span class="mini">Nenhuma turma. Crie uma ou sincronize com o computador.</span>';
    ts.forEach(function (t) { var b = document.createElement('button'); b.className = 'chipT' + (t === sel ? ' on' : ''); b.textContent = t + ' (' + alunosDaTurma(t).length + ')'; b.onclick = function () { ir('turmas', t); }; cc.appendChild(b); });
    if (!sel) return;
    var lst = alunosDaTurma(sel, true), info = DB.turmas[sel] || {};
    var corpo = $('tCorpo');
    corpo.innerHTML = '<div class="card"><div class="linha" style="justify-content:space-between"><h2 class="section-title" style="margin:0">Turma ' + esc(sel) + (info.curso ? ' · <span class="mini">' + esc(info.curso) + '</span>' : '') + '</h2>' +
      '<div class="linha"><button class="btn sec" id="tImp">📋 Colar lista</button></div></div>' +
      '<div class="linha" style="margin:12px 0"><input id="tNome" placeholder="Nome do aluno" style="flex:1 1 220px"><button class="btn" id="tAdd">＋ Incluir</button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Nº</th><th>Aluno</th><th></th></tr></thead><tbody>' +
      lst.map(function (a) {
        return '<tr' + (a.ativo === false ? ' style="opacity:.5"' : '') + '><td><b>' + (a.numero ? n2(a.numero) : '—') + '</b></td><td>' + esc(a.nome) +
          (a.origem === 'app' && !a.sync ? ' <span class="badge off">novo</span>' : '') + (a.ativo === false ? ' <span class="badge">retirado</span>' : '') +
          '</td><td style="text-align:right"><button class="btn sec btn-sm" data-id="' + esc(a.id) + '" data-acao="' + (a.ativo === false ? 'reativar' : 'retirar') + '">' + (a.ativo === false ? 'Reativar' : 'Retirar') + '</button></td></tr>';
      }).join('') + '</tbody></table></div><p class="mini">Retirar não apaga o aluno do computador: ele sai da lista e deixa de receber prova. Os números dos colegas seguintes mudam.</p></div>';
    function incluir(nome) {
      nome = nomeLimpo(nome); if (!nome) return false;
      if (DB.alunos.some(function (a) { return a.turma === sel && norm(a.nome) === norm(nome) && a.ativo !== false; })) { aviso(nome + ' já está na turma.'); return false; }
      DB.alunos.push({ id: 'app:' + rnd(8), nome: nome, turma: sel, ativo: true, origem: 'app', sync: false }); return true;
    }
    $('tAdd').onclick = function () { if (incluir($('tNome').value)) { salvar(); ir('turmas', sel); } };
    $('tNome').onkeydown = function (e) { if (e.key === 'Enter') $('tAdd').click(); };
    $('tImp').onclick = function () {
      perguntar('Colar lista de alunos', '<p class="mini">Um nome por linha (pode colar do Excel).</p><textarea id="tLista" style="width:100%;min-height:180px;border:1px solid var(--border);border-radius:10px;padding:10px;font:inherit"></textarea>', function (ok) {
        if (!ok) return; var n = 0; $('tLista').value.split(/\r?\n/).forEach(function (l) { if (incluir(l.split(/[;\t,]/)[0])) n++; });
        salvar(); aviso(n + ' aluno(s) incluído(s).'); ir('turmas', sel);
      }, 'Incluir');
    };
    [].forEach.call(corpo.querySelectorAll('button[data-acao]'), function (b) {
      b.onclick = function () {
        var a = DB.alunos.filter(function (x) { return x.id === b.dataset.id; })[0]; if (!a) return;
        a.ativo = b.dataset.acao === 'reativar';
        if (a.origem === 'pc') a.mudou = true;   // vai para o PC na sincronização
        salvar(); ir('turmas', sel);
      };
    });
  };

  // ---------------------------------------------------------------- PROVAS
  function corrigidosDe(p) { return Object.keys(DB.correcoes[p.codigo] || {}).length; }
  function listaProvas(alvo, limite) {
    var ps = Object.values(DB.provas).sort(function (a, b) { return String(b.criada || b.data || '').localeCompare(String(a.criada || a.data || '')); });
    if (limite) ps = ps.slice(0, limite);
    if (!ps.length) { alvo.innerHTML = '<div class="vazio">Nenhuma prova ainda. Toque em <b>Nova prova</b> ou sincronize com o computador.</div>'; return; }
    alvo.innerHTML = ps.map(function (p) {
      var tot = Object.keys(p.versoes).length, cor = corrigidosDe(p), nq = (p.questoes || (versaoDe(p, Object.keys(p.versoes)[0]) || {}).questoes || []).length;
      return '<div class="item" data-cod="' + esc(p.codigo) + '"><span class="ico">' + (p.origem === 'app' ? '📱' : '💻') + '</span><span class="tx"><b>' + esc(p.titulo || p.codigo) + '</b><span>' +
        esc(p.codigo) + ' · Turma ' + esc(p.turma || '—') + ' · ' + nq + ' questões' + (p.origem === 'app' && !p.sync ? ' · <b style="color:var(--yellow)">ainda não está no PC</b>' : '') + '</span>' +
        '<div class="prog"><i style="width:' + (tot ? Math.round(cor * 100 / tot) : 0) + '%"></i></div></span><span class="lado"><b>' + cor + '/' + tot + '</b><br>corrigidos</span></div>';
    }).join('');
    [].forEach.call(alvo.querySelectorAll('.item'), function (el) { el.onclick = function () { ir('prova', { codigo: el.dataset.cod }); }; });
  }
  VIEWS.provas = function () {
    h(cab('Provas', 'As provas criadas aqui (📱) e as do computador (💻).', '<button class="btn" id="pNova">＋ Nova prova</button>') + '<div class="lista" id="pLista"></div>');
    $('pNova').onclick = function () { ir('novaProva'); };
    listaProvas($('pLista'));
  };

  var TIPOS = [['ABCDE', 'Objetivas A a E'], ['ABCD', 'Objetivas A a D'], ['ABC', 'Objetivas A a C (TEA)'], ['VF', 'Verdadeiro ou Falso'], ['SN', 'Sim ou Não'], ['DISC', 'Discursivas']];
  VIEWS.novaProva = function (arg) {
    var ts = turmasOrd();
    if (!ts.length) { h(cab('Nova prova') + '<div class="card vazio">Cadastre uma turma com alunos primeiro (ou sincronize com o computador).<br><br><button class="btn" id="npT">Ir para Turmas e alunos</button></div>'); $('npT').onclick = function () { ir('turmas'); }; return; }
    var hoje = new Date().toISOString().slice(0, 10);
    var d = h(cab('Nova prova', 'Monte a prova por partes, marque o gabarito e gere os cartões.') +
      '<div class="card"><div class="form2"><div class="field"><label>Título / disciplina</label><input id="npTit" placeholder="ex.: AV1 Inteligência Artificial"></div>' +
      '<div class="field"><label>Data</label><input type="date" id="npData" value="' + hoje + '"></div>' +
      '<div class="field"><label>Turma</label><select id="npTurma">' + ts.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Alunos</label><select id="npQuem"><option value="todos">Todos da turma</option><option value="escolher">Escolher alunos</option></select></div></div>' +
      '<div id="npSel" class="oculto" style="margin-top:10px"></div></div>' +
      '<div class="card"><h2 class="section-title">1. Composição (na ordem das questões)</h2><div id="npComp"></div><button class="btn sec" id="npAddP" type="button">＋ Adicionar parte</button><p class="mini" id="npRes"></p></div>' +
      '<div class="card"><h2 class="section-title">2. Gabarito</h2><p class="mini" style="margin:0 0 6px">Toque na resposta certa. Digite de uma vez (opcional): <input id="npRapido" placeholder="ex.: CAEBDACB VF" style="width:200px;padding:6px 8px"></p><div class="gabgrid" id="npGab"></div></div>' +
      '<div class="card"><h2 class="section-title">3. Cartões</h2><label class="checkbox" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="npBranco"> Também gerar um cartão em branco (o aluno marca o Nº nas bolhas — para quem chegou depois ou cópias)</label></div>' +
      '<div class="barra-fixa"><button class="btn sec" id="npCanc">Cancelar</button><button class="btn ok" id="npSalvar">✓ Salvar prova</button></div>');
    var partes = [[8, 'ABCDE'], [2, 'DISC']], gab = [];
    function questoes() { var out = [], n = 1; partes.forEach(function (p) { for (var i = 0; i < p[0]; i++) out.push({ numero: n++, tipo: p[1] === 'DISC' ? 'discursiva' : 'objetiva', rotulos: p[1] === 'DISC' ? '' : p[1] }); }); return out.slice(0, 100); }
    function desenhaComp() {
      var box = $('npComp'); box.innerHTML = '';
      partes.forEach(function (p, i) {
        var l = document.createElement('div'); l.className = 'comp-l';
        l.innerHTML = '<input type="number" min="1" max="100" value="' + p[0] + '"><select>' + TIPOS.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === p[1] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select><button class="btn sec btn-sm" type="button">✕</button>';
        l.querySelector('input').oninput = function () { p[0] = Math.max(1, Math.min(100, parseInt(this.value) || 1)); desenhaGab(); };
        l.querySelector('select').onchange = function () { p[1] = this.value; desenhaGab(); };
        l.querySelector('button').onclick = function () { if (partes.length > 1) { partes.splice(i, 1); desenhaComp(); } };
        box.appendChild(l);
      });
      desenhaGab();
    }
    function desenhaGab() {
      var qs = questoes(), box = $('npGab'); box.innerHTML = '';
      var n = 1, txt = []; partes.forEach(function (p) { var a = n, b = Math.min(100, n + p[0] - 1); txt.push((a === b ? a : a + '–' + b) + ': ' + TIPOS.filter(function (t) { return t[0] === p[1]; })[0][1].replace('Objetivas ', '')); n = b + 1; });
      $('npRes').textContent = qs.length + ' questões · ' + txt.join(' · ');
      qs.forEach(function (q, i) {
        var el = document.createElement('div'); el.className = 'gq';
        if (q.tipo === 'discursiva') { gab[i] = '*'; el.innerHTML = '<span class="n">' + n2(q.numero) + '</span><span class="mini">discursiva (nota na correção)</span>'; }
        else {
          if (!gab[i] || gab[i] === '*' || q.rotulos.indexOf(gab[i]) < 0) gab[i] = '';
          if (!gab[i]) el.classList.add('falta');
          el.innerHTML = '<span class="n">' + n2(q.numero) + '</span>' + q.rotulos.split('').map(function (l) { return '<button type="button" class="' + (gab[i] === l ? 'on' : '') + '" data-l="' + l + '">' + l + '</button>'; }).join('');
          [].forEach.call(el.querySelectorAll('button'), function (b) { b.onclick = function () { gab[i] = b.dataset.l; desenhaGab(); }; });
        }
        box.appendChild(el);
      });
      gab.length = qs.length;
    }
    $('npAddP').onclick = function () { partes.push([2, 'VF']); desenhaComp(); };
    $('npRapido').oninput = function () {
      var s = this.value.toUpperCase().replace(/[^A-JVFSN]/g, ''), qs = questoes(), k = 0;
      qs.forEach(function (q, i) { if (q.tipo === 'objetiva' && k < s.length) { var c = s[k++]; if (q.rotulos.indexOf(c) >= 0) gab[i] = c; } });
      desenhaGab();
    };
    function selAlunos() {
      var t = $('npTurma').value, box = $('npSel');
      if ($('npQuem').value !== 'escolher') { box.classList.add('oculto'); return; }
      box.classList.remove('oculto');
      box.innerHTML = '<div class="sel-alunos">' + alunosDaTurma(t).map(function (a) { return '<label><input type="checkbox" value="' + esc(a.id) + '" checked> ' + n2(a.numero) + ' — ' + esc(a.nome) + '</label>'; }).join('') + '</div>';
    }
    $('npTurma').onchange = selAlunos; $('npQuem').onchange = selAlunos;
    $('npCanc').onclick = function () { ir('provas'); };
    $('npSalvar').onclick = function () {
      var tit = nomeLimpo($('npTit').value), t = $('npTurma').value, qs = questoes();
      if (!tit) { aviso('Informe o título da prova.'); $('npTit').focus(); return; }
      var faltam = qs.filter(function (q, i) { return q.tipo === 'objetiva' && !gab[i]; }).map(function (q) { return q.numero; });
      if (faltam.length) { aviso('Marque o gabarito das questões: ' + faltam.join(', ')); return; }
      var alunos = alunosDaTurma(t);
      if ($('npQuem').value === 'escolher') { var ids = [].map.call(document.querySelectorAll('#npSel input:checked'), function (x) { return x.value; }); alunos = alunos.filter(function (a) { return ids.indexOf(a.id) >= 0; }); }
      if (!alunos.length && !$('npBranco').checked) { aviso('A turma não tem alunos. Inclua alunos ou marque o cartão em branco.'); return; }
      var codigo; do { codigo = 'AP-' + rnd(6); } while (DB.provas[codigo]);
      var gabarito = {}; qs.forEach(function (q, i) { if (q.tipo === 'objetiva') gabarito[String(q.numero)] = gab[i]; });
      var p = { codigo: codigo, titulo: tit, turma: t, data: $('npData').value, criada: agoraISO(), origem: 'app', sync: false,
                questoes: qs, gabarito: gabarito, anuladas: [], versoes: {} };
      alunos.forEach(function (a, i) { p.versoes[String(i + 1)] = { aluno: a.nome, numero: a.numero, turma: t, aluno_id: a.id, cartao: novoCartaoId(), rotulo: 'ÚNICA' }; });
      if ($('npBranco').checked) p.cartaoBranco = novoCartaoId();
      DB.provas[codigo] = p; salvar();
      aviso('✓ Prova ' + codigo + ' criada.'); ir('prova', { codigo: codigo, aba: 'cartoes' });
    };
    desenhaComp();
  };

  // ---------------------------------------------------------------- PROVA (detalhe)
  VIEWS.prova = function (arg) {
    var p = DB.provas[arg.codigo]; if (!p) { ir('provas'); return; }
    var aba = arg.aba || 'resumo', tot = Object.keys(p.versoes).length;
    h(cab(esc(p.titulo || p.codigo), esc(p.codigo) + ' · Turma ' + esc(p.turma || '—') + (p.data ? ' · ' + esc(p.data.split('-').reverse().join('/')) : '') + ' · ' + (p.origem === 'app' ? 'criada no celular' : 'do computador')) +
      '<div class="abas">' + [['resumo', '📊 Resultados'], ['corrigir', '✅ Corrigir'], ['cartoes', '🖨️ Cartões'], ['gabarito', '🔑 Gabarito']].map(function (a) { return '<button data-a="' + a[0] + '" class="' + (a[0] === aba ? 'on' : '') + '">' + a[1] + '</button>'; }).join('') + '</div><div id="pvCorpo"></div>');
    [].forEach.call(document.querySelectorAll('.abas button'), function (b) { b.onclick = function () { ir('prova', { codigo: p.codigo, aba: b.dataset.a }); }; });
    var corpo = $('pvCorpo');
    var vs = Object.keys(p.versoes).sort(function (a, b) { return (p.versoes[a].numero || 0) - (p.versoes[b].numero || 0) || String(p.versoes[a].aluno).localeCompare(p.versoes[b].aluno); });

    if (aba === 'resumo') {
      var linhas = [], notas = [];
      vs.forEach(function (v) { var r = regDe(p.codigo, v), c = r ? calcular(p, v, r) : null; if (c) notas.push(c.nota10); linhas.push({ v: v, r: r, c: c }); });
      var media = notas.length ? notas.reduce(function (a, b) { return a + b; }, 0) / notas.length : null;
      var acima = notas.filter(function (n) { return n >= 6; }).length;
      var html = '<div class="kpi4"><div class="card"><b>' + fmt(media) + '</b><small>Média (0–10)</small></div><div class="card"><b>' + notas.length + '/' + tot + '</b><small>Corrigidos</small></div>' +
        '<div class="card"><b>' + acima + '</b><small>Nota ≥ 6</small></div><div class="card"><b>' + (notas.length ? fmt(Math.max.apply(null, notas)) + ' · ' + fmt(Math.min.apply(null, notas)) : '–') + '</b><small>Maior · menor</small></div></div>';
      html += '<div class="card"><div class="linha" style="justify-content:space-between"><h2 class="section-title" style="margin:0">Notas</h2><button class="btn sec btn-sm" id="pvCsv">⬇ Planilha (CSV)</button></div><div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Nº</th><th>Aluno</th><th>Acertos</th><th>Nota</th><th>0–10</th><th></th></tr></thead><tbody>' +
        linhas.map(function (l) {
          var dv = p.versoes[l.v];
          return '<tr><td>' + n2(dv.numero) + '</td><td>' + esc(dv.aluno) + (dv.adaptada ? ' <span class="badge">TEA</span>' : '') + (l.c && l.c.pendentes.length ? ' <span class="badge off">discursiva</span>' : '') + (l.r && !l.r.sync ? ' <span class="badge off">não enviado</span>' : '') + '</td>' +
            (l.c ? '<td>' + l.c.acertos + '/' + l.c.total + '</td><td><b>' + fmt(l.c.nota, 1) + '</b></td><td style="color:' + (l.c.nota10 >= 6 ? 'var(--green)' : 'var(--red)') + ';font-weight:800">' + fmt(l.c.nota10) + '</td>' : '<td colspan="3" class="mini">sem correção</td>') +
            '<td style="text-align:right"><button class="btn sec btn-sm" data-v="' + esc(l.v) + '">' + (l.c ? 'Ver' : 'Corrigir') + '</button></td></tr>';
        }).join('') + '</tbody></table></div></div>';
      // análise por questão (provas sem embaralhar: criadas no celular ou externas)
      if (p.origem === 'app' || p.externa) {
        var vv0 = versaoDe(p, vs[0] || Object.keys(p.versoes)[0]);
        html += '<div class="card"><h2 class="section-title">Acertos por questão</h2><div class="table-wrap"><table><thead><tr><th>Q</th><th>Gab.</th><th>% acerto</th><th>Respostas</th></tr></thead><tbody>' +
          vv0.questoes.filter(function (q) { return (q.tipo || 'objetiva') === 'objetiva' && vv0.gabarito[String(q.numero)]; }).map(function (q) {
            var k = String(q.numero), g = vv0.gabarito[k], cont = {}, n = 0, ac = 0;
            linhas.forEach(function (l) { if (!l.r) return; var m = (l.r.respostas || {})[k] || '-'; cont[m] = (cont[m] || 0) + 1; n++; if (m === g) ac++; });
            var pct = n ? ac * 100 / n : null;
            return '<tr><td><b>' + n2(q.numero) + '</b></td><td>' + g + '</td><td style="font-weight:800;color:' + (pct == null ? 'inherit' : pct >= 70 ? 'var(--green)' : pct >= 45 ? 'var(--yellow)' : 'var(--red)') + '">' + (pct == null ? '–' : fmt(pct, 0) + '%') + '</td><td class="mini">' +
              Object.keys(cont).sort().map(function (x) { return (x === g ? '<b style="color:var(--green)">' : '') + (x === '-' ? 'branco' : x) + ': ' + cont[x] + (x === g ? '</b>' : ''); }).join(' · ') + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      } else html += '<p class="mini">As questões desta prova foram embaralhadas no computador: a análise completa por questão (distratores e discriminação) fica no PC, em Análise de itens.</p>';
      corpo.innerHTML = html;
      [].forEach.call(corpo.querySelectorAll('button[data-v]'), function (b) { b.onclick = function () { ir('corrigir', { codigo: p.codigo, v: b.dataset.v }); }; });
      $('pvCsv').onclick = function () {
        var rows = [['Nº', 'Aluno', 'Turma', 'Acertos', 'Erros', 'Em branco', 'Anuladas', 'Pontos', 'Total', 'Nota 0-10', 'Situação']];
        linhas.forEach(function (l) { var dv = p.versoes[l.v]; rows.push(l.c ? [n2(dv.numero), dv.aluno, dv.turma, l.c.acertos, l.c.erros, l.c.brancos, l.c.anuladas, l.c.nota, l.c.total, fmt(l.c.nota10), l.c.nota10 >= 6 ? 'NA MÉDIA' : 'ABAIXO DA MÉDIA'] : [n2(dv.numero), dv.aluno, dv.turma, '', '', '', '', '', '', '', 'SEM CORREÇÃO']); });
        baixarCSV('notas_' + p.codigo + '.csv', rows);
      };
    }

    if (aba === 'corrigir') {
      corpo.innerHTML = '<div class="kpis" style="margin-bottom:14px"><button class="acao-grande prim" id="pcCam"><span class="ico">📷</span><span><b>Câmera</b><span>Lê os cartões desta prova</span></span></button>' +
        '<button class="acao-grande" id="pcFot"><span class="ico">🖼️</span><span><b>Fotos</b><span>Da galeria</span></span></button></div>' +
        '<div class="card"><h2 class="section-title">Corrigir à mão (ou dar nota das discursivas)</h2><div class="lista">' + vs.map(function (v) {
          var dv = p.versoes[v], r = regDe(p.codigo, v), c = r ? calcular(p, v, r) : null;
          return '<div class="item" data-v="' + esc(v) + '"><span class="ico">' + n2(dv.numero) + '</span><span class="tx"><b>' + esc(dv.aluno) + '</b><span>' + (c ? 'Nota ' + fmt(c.nota, 1) + '/' + c.total + (c.pendentes.length ? ' · discursivas pendentes' : '') : 'sem correção') + '</span></span><span class="lado">' + (c ? '✓' : '›') + '</span></div>';
        }).join('') + '</div></div>';
      [].forEach.call(corpo.querySelectorAll('.item'), function (el) { el.onclick = function () { ir('corrigir', { codigo: p.codigo, v: el.dataset.v }); }; });
      $('pcCam').onclick = function () { camera.abrir(); }; $('pcFot').onclick = function () { $('inFotos').click(); };
    }

    if (aba === 'cartoes') {
      var podeGerar = p.origem === 'app' || vs.some(function (v) { return p.versoes[v].cartao; });
      corpo.innerHTML = '<div class="card"><h2 class="section-title">Imprimir cartões-resposta</h2>' +
        (podeGerar ? '<div class="linha"><div class="field"><label>Cartões por folha</label><select id="ccPor"><option value="4">4 (padrão, 80×107 mm)</option><option value="2">2</option><option value="1">1 (folha inteira)</option></select></div>' +
          '<div class="field"><label>Quais</label><select id="ccQuais"><option value="todos">Todos os alunos (' + vs.length + ')</option><option value="pend">Só quem não tem nota</option>' + (p.cartaoBranco ? '<option value="branco">Cartões em branco (Nº nas bolhas)</option>' : '') + '</select></div>' +
          '<div class="field" id="ccCopBox" style="display:none"><label>Cópias</label><input type="number" id="ccCop" value="10" min="1" max="200" style="width:90px"></div>' +
          '<button class="btn" id="ccImp" style="align-self:flex-end">🖨️ Imprimir / salvar PDF</button></div>' +
          '<p class="mini">Imprima em tamanho real (100%), papel A4 branco. Corte pela linha tracejada.</p><div id="ccPrev" class="folhaImp" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr));margin-top:12px"></div>'
          : '<p class="mini">Os cartões desta prova são impressos pelo computador (junto com a prova).</p>') + '</div>';
      if (podeGerar) {
        var prev = function () {
          var q = $('ccQuais').value; $('ccCopBox').style.display = q === 'branco' ? '' : 'none';
          $('ccPrev').innerHTML = selecionados().slice(0, 6).map(function (s) { return '<div class="cel">' + s + '</div>'; }).join('') + (selecionados().length > 6 ? '<div class="mini" style="align-self:center">+ ' + (selecionados().length - 6) + ' cartões</div>' : '');
        };
        var selecionados = function () {
          var q = $('ccQuais').value;
          if (q === 'branco') { var n = Math.max(1, Math.min(200, parseInt($('ccCop').value) || 1)), s = svgDoCartao(p, null, true), out = []; for (var i = 0; i < n; i++) out.push(s); return out; }
          return vs.filter(function (v) { return q !== 'pend' || !regDe(p.codigo, v); }).map(function (v) { return p.origem === 'app' ? svgDoCartao(p, v, false) : svgPC(p, v); }).filter(Boolean);
        };
        $('ccQuais').onchange = prev; $('ccCop').oninput = prev;
        $('ccImp').onclick = function () { imprimirCartoes(selecionados(), parseInt($('ccPor').value), p.codigo); };
        prev();
      }
    }

    if (aba === 'gabarito') {
      var vv = versaoDe(p, vs[0] || Object.keys(p.versoes)[0]), anul = p.anuladas || [];
      var editavel = p.origem === 'app';
      corpo.innerHTML = '<div class="card"><h2 class="section-title">' + (editavel ? 'Editar gabarito e anular' : 'Gabarito (versão ' + esc(vs[0]) + ')') + '</h2>' +
        (editavel ? '<p class="mini">Ao trocar uma resposta ou anular, as notas já lidas são recalculadas na hora.</p>' : '<p class="mini">Esta prova veio do computador: edite o gabarito lá (Gabaritos → Editar) e sincronize. Cada aluno pode ter a ordem embaralhada.</p>') +
        '<div class="gabgrid" id="gbGrid"></div></div>';
      var grid = $('gbGrid');
      vv.questoes.forEach(function (q) {
        var k = String(q.numero), el = document.createElement('div'), ob = (q.tipo || 'objetiva') === 'objetiva' && vv.gabarito[k];
        el.className = 'gq' + (anul.indexOf(Number(q.numero)) >= 0 ? ' anul' : '');
        var rot = rotulosQ(q, p.nalt);
        el.innerHTML = '<span class="n">' + n2(q.numero) + '</span>' + (ob ? rot.split('').map(function (l) { return '<button data-l="' + l + '" class="' + (vv.gabarito[k] === l ? 'on' : '') + '"' + (editavel ? '' : ' disabled') + '>' + l + '</button>'; }).join('') : '<span class="mini">discursiva</span>') +
          (editavel ? '<button data-anul="1" class="' + (anul.indexOf(Number(q.numero)) >= 0 ? 'on er' : 'er') + '" title="Anular (ponto para todos)">ANUL</button>' : (anul.indexOf(Number(q.numero)) >= 0 ? '<span class="tipo">anulada</span>' : ''));
        if (editavel) {
          [].forEach.call(el.querySelectorAll('button[data-l]'), function (b) { b.onclick = function () { p.gabarito[k] = b.dataset.l; p.sync = false; salvar(); ir('prova', { codigo: p.codigo, aba: 'gabarito' }); aviso('Gabarito da questão ' + k + ' agora é ' + b.dataset.l + '.'); }; });
          el.querySelector('button[data-anul]').onclick = function () {
            var i = anul.indexOf(Number(q.numero)); if (i >= 0) anul.splice(i, 1); else anul.push(Number(q.numero));
            p.anuladas = anul; p.sync = false; salvar(); ir('prova', { codigo: p.codigo, aba: 'gabarito' });
          };
        }
        grid.appendChild(el);
      });
      if (editavel) h('<div class="card"><h2 class="section-title">Excluir prova</h2><p class="mini">Apaga a prova e as correções dela deste celular' + (p.sync ? ' (no computador ela continua)' : '') + '.</p><button class="btn" style="background:var(--red)" id="gbDel">Excluir prova</button></div>');
      if ($('gbDel')) $('gbDel').onclick = function () { perguntar('Excluir prova?', 'Apagar <b>' + esc(p.titulo) + '</b> e as correções dela deste celular?', function (ok) { if (!ok) return; delete DB.provas[p.codigo]; delete DB.correcoes[p.codigo]; salvar(); ir('provas'); }, 'Excluir'); };
    }
  };
  function svgPC(p, v) {
    var id = p.versoes[v].cartao, c = id && DB.cartoesPC[String(id)];
    if (!c || !c.layout_bruto) return '';
    return Cartao.svg(c.layout_bruto, id, { codigo: p.codigo, rotulo: p.versoes[v].rotulo || v, tipo_txt: p.versoes[v].adaptada ? 'ADAPTADA' : 'REGULAR', aluno: p.versoes[v].aluno, numero: n2(p.versoes[v].numero), turma: p.versoes[v].turma, discursivas: c.discursivas || [], logo: 'logo_iema.png' });
  }

  // ---------------------------------------------------------------- CORREÇÃO MANUAL
  VIEWS.corrigir = function (arg) {
    var p = DB.provas[arg.codigo]; if (!p) { ir('provas'); return; }
    var v = arg.v, dv = p.versoes[v], vv = versaoDe(p, v), r0 = regDe(p.codigo, v) || {};
    var resp = Object.assign({}, r0.respostas || {}), disc = Object.assign({}, r0.discursivas || {}), sel = 0;
    var vs = Object.keys(p.versoes).sort(function (a, b) { return (p.versoes[a].numero || 0) - (p.versoes[b].numero || 0); }), pos = vs.indexOf(v);
    h(cab(n2(dv.numero) + ' — ' + esc(dv.aluno), esc(p.titulo) + ' · ' + esc(p.codigo)) +
      '<div class="placar" id="cpPlacar"></div><div class="card"><div class="gabgrid" id="cpGrid"></div><p class="mini">Objetivas: toque na letra marcada pelo aluno (– = em branco). Discursivas: ✓ acertou, ✗ errou. Teclado: letras, <kbd>N</kbd> branco, <kbd>C</kbd>/<kbd>E</kbd> nas discursivas, <kbd>Enter</kbd> salva.</p>' +
      (r0.leitura ? '<p class="mini">Lido pela câmera em ' + esc(r0.quandoBR || '') + (r0.ajustes && r0.ajustes.length ? ' · ' + r0.ajustes.length + ' ajuste(s) manual(is)' : '') + '.</p>' : '') + '</div>' +
      '<div class="barra-fixa"><button class="btn sec" id="cpAnt"' + (pos <= 0 ? ' disabled' : '') + '>‹ Anterior</button><button class="btn ok" id="cpSalvar">✓ Salvar</button><button class="btn sec" id="cpProx"' + (pos >= vs.length - 1 ? ' disabled' : '') + '>Próximo ›</button></div>');
    var qs = vv.questoes;
    function desenha() {
      var grid = $('cpGrid'); grid.innerHTML = '';
      qs.forEach(function (q, i) {
        var k = String(q.numero), el = document.createElement('div'), ob = (q.tipo || 'objetiva') === 'objetiva' && vv.gabarito[k];
        el.className = 'gq' + (i === sel ? ' sel' : '') + ((p.anuladas || []).indexOf(Number(q.numero)) >= 0 ? ' anul' : '');
        if (i === sel) el.style.outline = '3px solid var(--blue-2)';
        if (ob) {
          var rot = rotulosQ(q, p.nalt), m = resp[k] || '';
          el.innerHTML = '<span class="n">' + n2(q.numero) + '</span>' + rot.split('').map(function (l) { return '<button data-l="' + l + '" class="' + (m === l ? (m === vv.gabarito[k] ? 'on ok' : 'on er') : '') + '">' + l + '</button>'; }).join('') + '<button data-l="-" class="' + (m === '-' ? 'on' : '') + '">–</button><span class="tipo">gab. ' + vv.gabarito[k] + '</span>';
        } else {
          var s = disc[k] || '';
          el.innerHTML = '<span class="n">' + n2(q.numero) + '</span><span class="mini">discursiva</span><button data-d="acertou" class="ok' + (s === 'acertou' ? ' on' : '') + '">✓</button><button data-d="errou" class="er' + (s === 'errou' ? ' on' : '') + '">✗</button><button data-d="" class="' + (!s ? 'on' : '') + '">–</button>';
        }
        [].forEach.call(el.querySelectorAll('button'), function (b) {
          b.onclick = function () { sel = i; if (b.dataset.l != null) resp[k] = b.dataset.l; else disc[k] = b.dataset.d; if (sel < qs.length - 1) sel++; desenha(); };
        });
        el.onclick = function (e) { if (e.target === el || e.target.className === 'n') { sel = i; desenha(); } };
        grid.appendChild(el);
      });
      var c = calcular(p, v, { respostas: resp, discursivas: disc });
      $('cpPlacar').innerHTML = '<div class="nota"><b>' + fmt(c.nota, 1) + '/' + c.total + '</b><small>Nota</small></div><div><b>' + c.acertos + '</b><small>Acertos</small></div><div><b>' + c.erros + '</b><small>Erros</small></div><div><b>' + fmt(c.nota10) + '</b><small>0 a 10</small></div>';
    }
    function salvarAqui(ir2) {
      gravarCorrecao(p, v, { respostas: resp, discursivas: disc, ajustes: r0.ajustes || [], leitura: r0.leitura || null, origem: r0.leitura ? 'leitura_optica' : 'manual' });
      aviso('✓ Nota salva: ' + dv.aluno);
      if (ir2 != null && vs[ir2]) ir('corrigir', { codigo: p.codigo, v: vs[ir2] }); else ir('prova', { codigo: p.codigo, aba: 'resumo' });
    }
    $('cpSalvar').onclick = function () { salvarAqui(); };
    $('cpProx').onclick = function () { salvarAqui(pos + 1); };
    $('cpAnt').onclick = function () { ir('corrigir', { codigo: p.codigo, v: vs[pos - 1] }); };
    document.onkeydown = function (e) {
      if (atual.view !== 'corrigir' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      var k = e.key.toUpperCase(), q = qs[sel], key = String(q.numero), ob = (q.tipo || 'objetiva') === 'objetiva' && vv.gabarito[key];
      if (k === 'ENTER') { e.preventDefault(); salvarAqui(pos + 1 < vs.length ? pos + 1 : null); return; }
      if (k === 'ARROWRIGHT' || k === 'ARROWDOWN') { sel = Math.min(qs.length - 1, sel + 1); desenha(); e.preventDefault(); return; }
      if (k === 'ARROWLEFT' || k === 'ARROWUP') { sel = Math.max(0, sel - 1); desenha(); e.preventDefault(); return; }
      if (ob) { var rot = rotulosQ(q, p.nalt); if (rot.indexOf(k) >= 0) resp[key] = k; else if (k === 'N' || k === '-') resp[key] = '-'; else return; }
      else { if (k === 'C') disc[key] = 'acertou'; else if (k === 'E') disc[key] = 'errou'; else if (k === 'N') disc[key] = ''; else return; }
      if (sel < qs.length - 1) sel++; desenha();
    };
    desenha();
  };
  function gravarCorrecao(p, v, dados) {
    var c = calcular(p, v, dados);
    DB.correcoes[p.codigo] = DB.correcoes[p.codigo] || {};
    DB.correcoes[p.codigo][v] = { respostas: dados.respostas || {}, discursivas: dados.discursivas || {}, ajustes: dados.ajustes || [], leitura: dados.leitura || null,
      origem: dados.origem || 'manual', quando: agoraISO(), quandoBR: agoraBR(), nota: c.nota, total: c.total, sync: false };
    salvar(); enviarRapido();
    return c;
  }

  // ---------------------------------------------------------------- LER CARTÕES
  var leitura = { atual: null, sel: -1, fila: [] };
  VIEWS.ler = function () {
    h(cab('Ler cartões', 'Funciona com qualquer prova guardada no celular: o código do cartão diz de qual prova e aluno ele é.') +
      '<div id="boxAcoes"><div class="kpis"><button class="acao-grande prim" id="btCamera"><span class="ico">📷</span><span><b>Câmera ao vivo</b><span>Lê sozinho e confere na hora</span></span></button>' +
      '<button class="acao-grande" id="btFotos"><span class="ico">🖼️</span><span><b>Ler fotos</b><span>Da galeria ou tirar foto agora</span></span></button></div>' +
      '<p class="dica">Apoie o cartão numa mesa, com boa luz e sem sombra. Os <b>4 quadrados pretos</b> precisam aparecer inteiros.</p></div>' +
      '<section class="card oculto" id="boxRevisao"><div class="revisao"><div><canvas id="retCanvas"></canvas><p class="dica">Verde = acerto · vermelho = erro (contorno verde = a certa) · amarelo = dúvida.</p></div>' +
      '<div><p class="aluno" id="rvAluno">—</p><div class="meta" id="rvMeta"></div><div id="rvEscolhaAluno" class="field oculto" style="margin-top:10px"><label for="selAluno">Aluno (Nº marcado no cartão)</label><select id="selAluno"></select></div>' +
      '<div class="placar"><div class="nota"><b id="pNota">–</b><small>Nota</small></div><div><b id="pAc">–</b><small>Acertos</small></div><div><b id="pEr">–</b><small>Erros</small></div><div><b id="pBr">–</b><small>Em branco</small></div></div>' +
      '<div id="rvAvisos"></div><div class="qs" id="rvQs"></div><div class="teclas" id="teclas"></div>' +
      '<p class="dica">Toque numa questão para corrigir a leitura. <kbd>Enter</kbd> salva, <kbd>Esc</kbd> cancela.</p></div></div>' +
      '<div class="barraAcoes"><button class="btn sec" id="btDescartar">✕ Cancelar</button><button class="btn sec" id="btDeNovo">↻ Ler de novo</button><button class="btn ok" id="btSalvar">✓ Salvar nota</button></div></section>');
    $('btCamera').onclick = function () { camera.abrir(); };
    $('btFotos').onclick = function () { $('inFotos').click(); };
    $('btSalvar').onclick = salvarLeitura;
    $('btDescartar').onclick = function () { fecharRevisao(); proximaFoto(); };
    $('btDeNovo').onclick = function () { fecharRevisao(); camera.abrir(); };
    $('selAluno').onchange = function () { if (leitura.atual) { leitura.atual.versao = this.value || null; desenharRev(); } };
    if (leitura.atual) mostrarRevisao();
  };
  function obterCartao(id) {
    var c = cartaoDados(id);
    if (c && c.ok) return Promise.resolve(c);
    if (!conexao.url) return Promise.resolve({ ok: false, erro: 'O cartão nº ' + id + ' não está neste celular. Sincronize com o computador para baixar as provas dele.' });
    return api('/api/omr/cartao/' + id, { tempo: 4000 }).catch(function () { return { ok: false, erro: 'Cartão nº ' + id + ' não encontrado.' }; });
  }
  function processar(fonte) {
    var d = OMR.detectar(fonte, 1700);
    if (!d.ok) return Promise.resolve({ ok: false, erro: d.erro });
    return obterCartao(d.id).then(function (c) {
      if (!c.ok) return { ok: false, erro: c.erro };
      return { ok: true, det: d, cartao: c, lido: OMR.lerBolhas(d.cinza, d.H, c.layout) };
    });
  }
  function abrirRevisao(r) {
    var respostas = {};
    r.lido.itens.forEach(function (q) { respostas[q.numero] = q.tipo === 'unica' ? q.letra : (q.tipo === 'branco' ? '-' : ''); });
    var c = r.cartao, versao = c.sem_nome ? null : c.versao;
    if (c.sem_nome) { var a = (c.alunos_turma || []).filter(function (x) { return Number(x.numero) === r.lido.numero; })[0]; versao = a ? a.versao : null; }
    leitura.atual = { r: r, respostas: respostas, ajustes: [], versao: versao }; leitura.sel = -1;
    if (atual.view !== 'ler') ir('ler'); else mostrarRevisao();
  }
  function mostrarRevisao() {
    var c = leitura.atual.r.cartao;
    $('boxAcoes').classList.add('oculto'); $('boxRevisao').classList.remove('oculto'); camBoxOculto(true);
    $('rvAluno').textContent = c.sem_nome ? 'Aluno pelo Nº marcado' : (c.aluno || 'Cartão avulso');
    $('rvMeta').textContent = [c.codigo, c.disciplina, c.turma ? 'Turma ' + c.turma : '', c.numero_chamada ? 'Nº ' + n2(c.numero_chamada) : '', 'cartão ' + c.id].filter(Boolean).join(' · ');
    var esc_ = $('rvEscolhaAluno'), sel = $('selAluno');
    if (c.sem_nome) {
      esc_.classList.remove('oculto'); var prova = DB.provas[c.codigo];
      sel.innerHTML = '<option value="">— escolha o aluno —</option>' + (c.alunos_turma || []).slice().sort(function (a, b) { return (a.numero || 0) - (b.numero || 0); }).map(function (a) {
        return '<option value="' + esc(a.versao) + '">' + n2(a.numero) + ' — ' + esc(a.aluno) + (regDe(c.codigo, a.versao) ? '  (já corrigido)' : '') + '</option>'; }).join('');
      sel.value = leitura.atual.versao || '';
    } else esc_.classList.add('oculto');
    desenharRev(); window.scrollTo(0, 0);
  }
  function resumoLeitura() {
    var a = leitura.atual, c = a.r.cartao, gab = c.gabarito || {}, anul = c.anuladas || [], ac = 0, er = 0, br = 0, an = 0, duv = [];
    a.r.lido.itens.forEach(function (q) { var m = a.respostas[q.numero], g = gab[String(q.numero)]; if (anul.indexOf(q.numero) >= 0) { an++; return; } if (m === '') { duv.push(q.numero); return; } if (m === '-') br++; else if (g && m === g) ac++; else er++; });
    return { ac: ac, er: er, br: br, an: an, duv: duv, nota: ac + an };
  }
  function desenharRev() {
    var a = leitura.atual, r = a.r, c = r.cartao, gab = c.gabarito || {}, anul = c.anuladas || [];
    var cv = OMR.retificar(r.det.cinza, r.det.H, 430), ctx = cv.getContext('2d'), G = OMR.geometria, sx = cv.width / G.W, sy = cv.height / G.H, lay = c.layout;
    function ponto(u, v) { return [(u * 714 + 43) * sx, (v * 984 + 43) * sy]; }
    var rx = lay.rx * 714 * sx, ry = lay.ry * 984 * sy;
    r.lido.itens.forEach(function (q, qi) {
      var it = lay.itens[qi], m = a.respostas[q.numero], g = gab[String(q.numero)];
      it.bolhas.forEach(function (b) {
        var p = ponto(b.u, b.v), cor = null, cheia = false;
        if (m === '' && (b.letra === q.candidata || b.letra === q.segunda)) { cor = '#f59e0b'; cheia = true; }
        else if (b.letra === m) { cor = anul.indexOf(q.numero) >= 0 ? '#64748b' : (!g ? '#1d4f86' : (m === g ? '#16a34a' : '#dc2626')); cheia = true; }
        else if (g && b.letra === g && m !== g) cor = '#16a34a';
        if (!cor) return;
        ctx.beginPath(); ctx.ellipse(p[0], p[1], rx * 1.25, ry * 1.25, 0, 0, Math.PI * 2);
        if (cheia) { ctx.fillStyle = cor + '55'; ctx.fill(); } ctx.strokeStyle = cor; ctx.lineWidth = 2.2; ctx.stroke();
      });
    });
    var alvo = $('retCanvas'); alvo.width = cv.width; alvo.height = cv.height; alvo.getContext('2d').drawImage(cv, 0, 0);
    var s = resumoLeitura();
    $('pNota').textContent = fmt(s.nota, 1) + (c.total_questoes ? '/' + c.total_questoes : ''); $('pAc').textContent = s.ac; $('pEr').textContent = s.er; $('pBr').textContent = s.br;
    var av = [];
    if (s.duv.length) av.push(['duv', 'Confira ' + (s.duv.length === 1 ? 'a questão ' : 'as questões ') + s.duv.join(', ') + ' (marcação dupla, fraca ou rasurada).']);
    if (c.sem_nome && !a.versao) av.push(['duv', r.lido.numero == null ? 'Não consegui ler o Nº do aluno. Escolha na lista.' : 'Nº ' + r.lido.numero + ' não encontrado. Escolha o aluno.']);
    var ja = a.versao && regDe(c.codigo, a.versao); if (ja) av.push(['info', 'Este aluno já tem nota (' + fmt(ja.nota, 1) + '). Ao salvar, você confirma a troca.']);
    if (c.discursivas && c.discursivas.length) av.push(['info', 'Discursivas (' + c.discursivas.join(', ') + '): dê a nota em Provas → Corrigir. A nota acima é só das objetivas.']);
    $('rvAvisos').innerHTML = av.map(function (x) { return '<div class="aviso ' + x[0] + '">' + x[1] + '</div>'; }).join('');
    $('rvQs').innerHTML = r.lido.itens.map(function (q, qi) {
      var m = a.respostas[q.numero], g = gab[String(q.numero)], cls = 'q';
      if (anul.indexOf(q.numero) >= 0) cls += ' anulada'; if (m === '') cls += ' duvida'; else if (m === '-') cls += ' branco'; else if (g) cls += (m === g ? ' acerto' : ' erro');
      if (a.ajustes.some(function (x) { return x.q === q.numero; })) cls += ' manual'; if (qi === leitura.sel) cls += ' sel';
      return '<div class="' + cls + '" data-i="' + qi + '"><span class="n">' + n2(q.numero) + '</span><span class="m">' + (m === '' ? '?' : (m === '-' ? '–' : m)) + '</span><span class="g">' + (g ? 'gab. ' + g : '') + '</span></div>';
    }).join('');
    [].forEach.call($('rvQs').children, function (el) { el.onclick = function () { leitura.sel = Number(el.dataset.i); desenharRev(); }; });
    var tk = $('teclas');
    if (leitura.sel >= 0) { var q = r.lido.itens[leitura.sel];
      tk.innerHTML = '<span class="meta" style="align-self:center">Questão ' + q.numero + ':</span>' + q.letras.map(function (l) { return '<button class="btn sec" data-l="' + l + '">' + l + '</button>'; }).join('') + '<button class="btn sec" data-l="-">Em branco</button>';
      [].forEach.call(tk.querySelectorAll('button'), function (b) { b.onclick = function () { marcarLeitura(b.dataset.l); }; });
    } else tk.innerHTML = '';
    var bloq = s.duv.length > 0 || (c.sem_nome && !a.versao) || !DB.provas[c.codigo] && !conexao.url;
    $('btSalvar').disabled = bloq; $('btSalvar').textContent = s.duv.length ? 'Resolva as dúvidas para salvar' : '✓ Salvar nota';
  }
  function marcarLeitura(l) {
    var a = leitura.atual; if (!a || leitura.sel < 0) return; var q = a.r.lido.itens[leitura.sel];
    if (l !== '-' && q.letras.indexOf(l) < 0) return;
    if (a.respostas[q.numero] !== l) a.ajustes.push({ q: q.numero, de: a.respostas[q.numero] || '?', para: l, leitura: q.tipo, quando: agoraISO() });
    a.respostas[q.numero] = l;
    var prox = -1; a.r.lido.itens.forEach(function (qq, i) { if (prox < 0 && i > leitura.sel && a.respostas[qq.numero] === '') prox = i; });
    if (prox >= 0) leitura.sel = prox; desenharRev();
  }
  function salvarLeitura() {
    var a = leitura.atual; if (!a || $('btSalvar').disabled) return;
    var c = a.r.cartao, p = DB.provas[c.codigo];
    var fazer = function () {
      var resp = {}; Object.keys(a.respostas).forEach(function (k) { resp[k] = a.respostas[k]; });
      var nomeAluno;
      if (p) {
        var r0 = regDe(p.codigo, a.versao) || {};
        var cc = gravarCorrecao(p, a.versao, { respostas: resp, discursivas: r0.discursivas || {}, ajustes: a.ajustes, leitura: { cartao: c.id, quando: agoraISO() }, origem: 'leitura_optica' });
        nomeAluno = p.versoes[a.versao].aluno;
        DB.hist.unshift({ quando: agoraBR(), codigo: c.codigo, aluno: nomeAluno, nota: cc.nota, total: cc.total, status: 'ok' }); DB.hist = DB.hist.slice(0, 300); salvar();
        aviso('✓ Nota salva: ' + nomeAluno + ' — ' + fmt(cc.nota, 1));
      }
      fecharRevisao(); proximaFoto();
    };
    if (!p) { aviso('Prova não está no celular. Sincronize com o computador.'); return; }
    if (regDe(p.codigo, a.versao)) perguntar('Substituir nota?', esc(p.versoes[a.versao].aluno) + ' já tem nota salva. Trocar pela desta leitura?', function (ok) { if (ok) fazer(); }, 'Substituir');
    else fazer();
  }
  function fecharRevisao() {
    leitura.atual = null; if ($('boxRevisao')) { $('boxRevisao').classList.add('oculto'); $('boxAcoes').classList.remove('oculto'); }
    if (camera.ativa) { camBoxOculto(false); camera.retomar(); }
  }
  function proximaFoto() {
    if (leitura.atual || !leitura.fila.length) return;
    var f = leitura.fila.shift(), img = new Image();
    img.onload = function () { processar(img).then(function (r) { URL.revokeObjectURL(img.src); if (r.ok) abrirRevisao(r); else { aviso('⚠ ' + (f.name || 'foto') + ': ' + r.erro); proximaFoto(); } }); };
    img.onerror = function () { aviso('Não consegui abrir ' + f.name); proximaFoto(); };
    img.src = URL.createObjectURL(f);
  }
  $('inFotos').onchange = function () { leitura.fila = [].slice.call(this.files || []); this.value = ''; if (atual.view !== 'ler') ir('ler'); proximaFoto(); };
  document.addEventListener('keydown', function (ev) {
    if (!leitura.atual || atual.view !== 'ler' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    var k = ev.key.toUpperCase(), n = leitura.atual.r.lido.itens.length, q = leitura.sel >= 0 ? leitura.atual.r.lido.itens[leitura.sel] : null;
    if (q && k.length === 1 && q.letras.indexOf(k) >= 0) { ev.preventDefault(); marcarLeitura(k); return; }
    if (k === 'ENTER' || k === 'S') { ev.preventDefault(); salvarLeitura(); }
    else if (k === 'ESCAPE') { fecharRevisao(); proximaFoto(); }
    else if (k === 'ARROWRIGHT' || k === 'ARROWDOWN') { leitura.sel = Math.min(n - 1, leitura.sel + 1); desenharRev(); ev.preventDefault(); }
    else if (k === 'ARROWLEFT' || k === 'ARROWUP') { leitura.sel = Math.max(0, leitura.sel - 1); desenharRev(); ev.preventDefault(); }
    else if ((k === 'N' || k === '-' || k === 'DELETE' || k === 'BACKSPACE') && q) { ev.preventDefault(); marcarLeitura('-'); }
  });

  // câmera ao vivo
  function camBoxOculto(o) { $('camBox').classList.toggle('oculto', o); }
  var camera = {
    ativa: false, stream: null, pausada: false, ultimo: null, estavel: 0, timer: null,
    abrir: function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { aviso('Câmera ao vivo indisponível aqui. Use "Ler fotos".'); $('inFotos').click(); return; }
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }).then(function (s) {
        camera.stream = s; camera.ativa = true; var v = $('video'); v.srcObject = s; v.play(); camBoxOculto(false); camera.pausada = false; camera.loop();
      }).catch(function (e) { aviso('Não foi possível abrir a câmera (' + e.name + '). Libere a câmera para o ELBS ou use "Ler fotos".'); });
    },
    fechar: function () { camera.ativa = false; clearTimeout(camera.timer); if (camera.stream) camera.stream.getTracks().forEach(function (t) { t.stop(); }); camBoxOculto(true); },
    retomar: function () { camera.pausada = false; camera.estavel = 0; camera.loop(); },
    loop: function () {
      clearTimeout(camera.timer); if (!camera.ativa || camera.pausada) return;
      var v = $('video'); if (v.readyState < 2) { camera.timer = setTimeout(camera.loop, 200); return; }
      var d = OMR.detectar(v, 900), ov = $('camOverlay'), r = ov.getBoundingClientRect(); ov.width = r.width; ov.height = r.height;
      var ctx = ov.getContext('2d'); ctx.clearRect(0, 0, ov.width, ov.height);
      var k = Math.max(r.width / v.videoWidth, r.height / v.videoHeight), ox = (r.width - v.videoWidth * k) / 2, oy = (r.height - v.videoHeight * k) / 2;
      if (d.pontos) { var e = d.cinza.escala; ctx.strokeStyle = d.ok ? '#22c55e' : '#f59e0b'; ctx.lineWidth = 4; ctx.beginPath();
        d.pontos.forEach(function (p, i) { var x = ox + p[0] / e * k, y = oy + p[1] / e * k; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke(); }
      if (d.ok) {
        camera.estavel = camera.ultimo === d.id ? camera.estavel + 1 : 1; camera.ultimo = d.id;
        $('camStatus').textContent = 'Cartão ' + d.id + ' encontrado — segure firme…';
        if (camera.estavel >= 2) {
          camera.pausada = true; $('camStatus').textContent = 'Lendo…';
          processar(v).then(function (res) {
            if (res.ok) { if (navigator.vibrate) navigator.vibrate(60); abrirRevisao(res); }
            else { $('camStatus').textContent = '⚠ ' + res.erro; setTimeout(camera.retomar, 1800); }
          }); return;
        }
      } else { camera.estavel = 0; $('camStatus').textContent = d.erro || 'Procurando o cartão…'; }
      camera.timer = setTimeout(camera.loop, 140);
    }
  };
  $('camFechar').onclick = function () { camera.fechar(); };

  // ---------------------------------------------------------------- HISTÓRICO
  VIEWS.historico = function () {
    h(cab('Leituras deste aparelho', 'Cartões lidos pela câmera ou por foto.', '<button class="btn sec" id="hCsv">⬇ Planilha (CSV)</button><button class="btn sec" id="hLimpar">Limpar lista</button>') +
      '<div class="table-wrap">' + (DB.hist.length ? '<table><thead><tr><th>Quando</th><th>Aluno</th><th>Prova</th><th>Nota</th></tr></thead><tbody>' +
        DB.hist.map(function (x) { return '<tr><td>' + esc(x.quando) + '</td><td>' + esc(x.aluno) + '</td><td>' + esc(x.codigo) + '</td><td><b>' + fmt(x.nota, 1) + '</b>/' + (x.total || '') + '</td></tr>'; }).join('') + '</tbody></table>' : '<div class="vazio">Nenhuma leitura ainda.</div>') + '</div>');
    $('hCsv').onclick = function () { baixarCSV('leituras.csv', [['Quando', 'Prova', 'Aluno', 'Nota', 'Total']].concat(DB.hist.map(function (x) { return [x.quando, x.codigo, x.aluno, fmt(x.nota, 1), x.total]; }))); };
    $('hLimpar').onclick = function () { DB.hist = []; salvar(); ir('historico'); };
  };

  // ---------------------------------------------------------------- impressão / arquivos
  function baixarCSV(nome, rows) {
    var csv = '\ufeff' + rows.map(function (l) { return l.map(function (v) { v = String(v == null ? '' : v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';'); }).join('\r\n');
    if (NO_APP && window.AndroidLeitor.salvarArquivo) { window.AndroidLeitor.salvarArquivo(nome, csv); return; }
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  }
  function imprimirCartoes(svgs, porFolha, nome) {
    if (!svgs.length) { aviso('Nenhum cartão para imprimir.'); return; }
    var cfg = { 1: { c: 1, r: 1, w: 190, hh: 254 }, 2: { c: 1, r: 2, w: 101, hh: 135 }, 4: { c: 2, r: 2, w: 80, hh: 107 } }[porFolha] || { c: 2, r: 2, w: 80, hh: 107 };
    var pags = [];
    for (var i = 0; i < svgs.length; i += cfg.c * cfg.r) pags.push(svgs.slice(i, i + cfg.c * cfg.r));
    var html = '<!doctype html><html><head><meta charset="utf-8"><title>Cartões ' + esc(nome) + '</title><style>@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial}' +
      '.pg{width:210mm;height:297mm;display:grid;grid-template-columns:repeat(' + cfg.c + ',1fr);grid-template-rows:repeat(' + cfg.r + ',1fr);page-break-after:always;break-after:page}' +
      '.cel{display:flex;align-items:center;justify-content:center;outline:.2mm dashed #c7ccd3;outline-offset:-.1mm}.cel svg{width:' + cfg.w + 'mm;height:' + cfg.hh + 'mm}' +
      '</style></head><body>' + pags.map(function (pg) { return '<div class="pg">' + pg.map(function (s) { return '<div class="cel">' + s + '</div>'; }).join('') + '</div>'; }).join('') + '</body></html>';
    if (NO_APP && window.AndroidLeitor.imprimir) { window.AndroidLeitor.imprimir(html, 'Cartões ' + nome); return; }
    var fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    setTimeout(function () { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(function () { fr.remove(); }, 2000); }, 600);
  }

  // ================================================================ conexão e sincronização
  var conexao = { url: null };
  function normalizar(s, porta) {
    s = (s || '').trim().replace(/\s+/g, '').replace(/,/g, '.'); if (!s) return null;
    if (!/^https?:\/\//.test(s)) s = 'http://' + s;
    s = s.replace(/\/leitor\/?.*$/, '').replace(/\/+$/, '');
    if (!/:\d+$/.test(s.replace(/^https?:\/\//, ''))) s += ':' + (porta || '5000');
    return s;
  }
  function api(caminho, opt) {
    opt = opt || {}; var b = NO_PC ? '' : conexao.url; if (b == null) return Promise.reject(new Error('sem conexão'));
    var ctrl = window.AbortController ? new AbortController() : null, t = setTimeout(function () { if (ctrl) ctrl.abort(); }, opt.tempo || 8000);
    var hd = { 'X-PIN': DB.pin || '' }; if (opt.corpo) hd['Content-Type'] = 'application/json';
    return fetch(b + caminho, { method: opt.corpo ? 'POST' : 'GET', headers: hd, body: opt.corpo ? JSON.stringify(opt.corpo) : undefined, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { clearTimeout(t); return r.json().then(function (j) { j._status = r.status; return j; }); });
  }
  function testar(url) {
    var ctrl = window.AbortController ? new AbortController() : null, t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 4000);
    return fetch(url + '/api/omr/ping', { signal: ctrl ? ctrl.signal : undefined }).then(function (r) { clearTimeout(t); return r.json(); })
      .then(function (j) { return j && j.ok ? { ok: true, url: url } : { ok: false, url: url, motivo: 'respondeu, mas não é a Central de Avaliações' }; })
      .catch(function (e) { clearTimeout(t); return { ok: false, url: url, motivo: (e && e.name === 'AbortError') ? 'tempo esgotado (o computador não respondeu)' : 'conexão recusada ou bloqueada' }; });
  }
  function conectar() {
    if (NO_PC) { conexao.url = ''; chip('Neste computador', 'ok'); return Promise.resolve(true); }
    var s = DB.servidor; if (!s) { conexao.url = null; chip('Trabalhando sem o PC', 'off'); return Promise.resolve(false); }
    var temPorta = /:\d+/.test(s.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    var tent = temPorta ? [normalizar(s)] : [normalizar(s, '5000'), normalizar(s, '5001')], res = [];
    return tent.reduce(function (p, u) { return p.then(function (ok) { if (ok) return ok; return testar(u).then(function (r) { res.push(r); return r.ok ? u : null; }); }); }, Promise.resolve(null))
      .then(function (u) { conexao.url = u; conexao.tentativas = res; chip(u ? 'PC conectado' : 'Sem o PC (offline)', u ? 'ok' : 'off'); return !!u; });
  }
  function pendentesSync() {
    var pend = { alunos: [], removidos: [], provas: [], correcoes: [], turmas: [] };
    if (!DB) return pend;
    Object.keys(DB.turmas).forEach(function (t) { if (DB.turmas[t].origem === 'app' && !DB.turmas[t].sync) pend.turmas.push(t); });
    DB.alunos.forEach(function (a) { if (a.origem === 'app' && !a.sync && a.ativo !== false) pend.alunos.push(a); if (a.origem === 'pc' && a.mudou) pend.removidos.push(a); });
    Object.values(DB.provas).forEach(function (p) { if (p.origem === 'app' && !p.sync) pend.provas.push(p); });
    Object.keys(DB.correcoes).forEach(function (c) { Object.keys(DB.correcoes[c]).forEach(function (v) { if (!DB.correcoes[c][v].sync) pend.correcoes.push({ codigo: c, versao: v, reg: DB.correcoes[c][v] }); }); });
    return pend;
  }
  function pacoteEnvio(soCorrecoes) {
    var pend = pendentesSync();
    var provasEnvio = soCorrecoes ? [] : pend.provas.map(function (p) {
      var cart = {};
      Object.keys(p.versoes).forEach(function (v) { var cp = cartaoParams(p, v, false); cart[p.versoes[v].cartao] = { versao: v, sem_nome: false, q: cp.q }; });
      if (p.cartaoBranco) { var cb = cartaoParams(p, null, true); cart[p.cartaoBranco] = { versao: Object.keys(p.versoes)[0] || '', sem_nome: true, q: cb.q }; }
      return { codigo: p.codigo, titulo: p.titulo, turma: p.turma, data: p.data, questoes: p.questoes, gabarito: p.gabarito, anuladas: p.anuladas || [], versoes: p.versoes, cartoes: cart };
    });
    var provasCod = {}; provasEnvio.forEach(function (p) { provasCod[p.codigo] = 1; });
    return {
      dispositivo: 'ELBS-' + DB.tag, turmas: soCorrecoes ? [] : pend.turmas.map(function (t) { return { turma: t, curso: DB.turmas[t].curso || '' }; }),
      alunos_novos: soCorrecoes ? [] : pend.alunos.map(function (a) { return { id: a.id, nome: a.nome, turma: a.turma }; }),
      alunos_mudados: soCorrecoes ? [] : pend.removidos.map(function (a) { return { chave: a.chave, nome: a.nome, turma: a.turma, ativo: a.ativo !== false }; }),
      provas: provasEnvio,
      correcoes: pend.correcoes.filter(function (c) { return !soCorrecoes || DB.provas[c.codigo] && (DB.provas[c.codigo].origem !== 'app' || DB.provas[c.codigo].sync); })
        .map(function (c) { return { codigo: c.codigo, versao: c.versao, respostas: c.reg.respostas, discursivas: c.reg.discursivas, ajustes: c.reg.ajustes, leitura: c.reg.leitura, origem: c.reg.origem, quando: c.reg.quando }; })
    };
  }
  function aplicarResultadoEnvio(env, res) {
    (res.correcoes || []).forEach(function (r) { if (r.ok && DB.correcoes[r.codigo] && DB.correcoes[r.codigo][r.versao]) DB.correcoes[r.codigo][r.versao].sync = true; });
    (res.provas || []).forEach(function (r) { if (r.ok && DB.provas[r.codigo]) DB.provas[r.codigo].sync = true; });
    (res.alunos || []).forEach(function (r) { DB.alunos.forEach(function (a) { if (a.id === r.id && r.ok) a.sync = true; }); });
    (res.alunos_mudados || []).forEach(function (r) { DB.alunos.forEach(function (a) { if (a.chave === r.chave && r.ok) a.mudou = false; }); });
    (res.turmas || []).forEach(function (t) { if (DB.turmas[t]) DB.turmas[t].sync = true; });
  }
  var enviando = false;
  function enviarRapido() {
    if (enviando || conexao.url == null) return;
    var env = pacoteEnvio(true); if (!env.correcoes.length) return;
    enviando = true;
    api('/api/sync/push', { corpo: env, tempo: 8000 }).then(function (res) { if (res.ok) { aplicarResultadoEnvio(env, res); salvar(); } }).catch(function () { }).then(function () { enviando = false; });
  }
  function receber(dados) {
    // turmas e alunos do computador substituem os antigos do computador; os novos do celular ficam
    Object.keys(dados.turmas || {}).forEach(function (t) { DB.turmas[t] = Object.assign({}, DB.turmas[t] || {}, { curso: dados.turmas[t].curso || '', origem: 'pc', sync: true }); });
    var locais = DB.alunos.filter(function (a) { return a.origem === 'app' && !a.sync; });
    var mudados = {}; DB.alunos.forEach(function (a) { if (a.origem === 'pc' && a.mudou) mudados[a.chave] = a.ativo; });
    DB.alunos = (dados.alunos || []).map(function (a) { return { id: 'pc:' + a.chave, chave: a.chave, nome: a.nome, turma: a.turma, ativo: a.chave in mudados ? mudados[a.chave] : a.ativo !== false, origem: 'pc', sync: true, mudou: a.chave in mudados }; }).concat(locais);
    // provas do PC
    // provas criadas no celular continuam sendo do celular (editáveis); as do PC são substituídas
    Object.keys(DB.provas).forEach(function (c) { if (DB.provas[c].origem !== 'app') delete DB.provas[c]; });
    Object.keys(dados.provas || {}).forEach(function (c) {
      var p = dados.provas[c];
      if (DB.provas[c] && DB.provas[c].origem === 'app') { if (DB.provas[c].sync !== false) DB.provas[c].sync = true; return; }
      if (p.origem_app) { p.origem = 'pc'; p.doCelular = true; }
      else p.origem = 'pc';
      DB.provas[c] = p;
    });
    DB.cartoesPC = dados.cartoes || {};
    // correções: as do PC entram; as do celular ainda não enviadas continuam
    var novas = {};
    Object.keys(dados.correcoes || {}).forEach(function (c) { novas[c] = {}; Object.keys(dados.correcoes[c]).forEach(function (v) { var r = dados.correcoes[c][v]; r.sync = true; novas[c][v] = r; }); });
    Object.keys(DB.correcoes).forEach(function (c) { Object.keys(DB.correcoes[c]).forEach(function (v) { var r = DB.correcoes[c][v]; if (!r.sync) { novas[c] = novas[c] || {}; novas[c][v] = r; } }); });
    DB.correcoes = novas;
    DB.ultimaSync = agoraBR();
  }
  function sincronizar(log) {
    log = log || function () { };
    return conectar().then(function (ok) {
      if (!ok) throw new Error('nao_conectou');
      var env = pacoteEnvio(false), n = env.provas.length + env.correcoes.length + env.alunos_novos.length + env.alunos_mudados.length + env.turmas.length;
      log('Enviando ' + n + ' alteração(ões) do celular…');
      return (n ? api('/api/sync/push', { corpo: env, tempo: 30000 }) : Promise.resolve({ ok: true, vazio: true })).then(function (res) {
        if (res._status === 401) throw new Error('pin');
        if (!res.ok && !res.vazio) throw new Error(res.erro || 'envio');
        if (!res.vazio) { aplicarResultadoEnvio(env, res); salvar(); log('✓ Enviado: ' + (res.resumo || '')); (res.avisos || []).forEach(function (a) { log('⚠ ' + a); }); }
        log('Baixando turmas, alunos, provas e notas do computador…');
        return api('/api/sync/pull', { tempo: 30000 });
      }).then(function (dados) {
        if (dados._status === 401) throw new Error('pin');
        if (!dados.ok) throw new Error(dados.erro || 'download');
        receber(dados); salvar();
        log('✓ Recebido: ' + Object.keys(dados.turmas || {}).length + ' turmas, ' + (dados.alunos || []).length + ' alunos, ' + Object.keys(dados.provas || {}).length + ' provas.');
        return true;
      });
    });
  }
  VIEWS.sync = function () {
    var pend = pendentesSync();
    h(cab('Sincronizar com o computador', 'Leva para o PC as provas, alunos e notas feitos no celular, e traz tudo o que está no PC.') +
      (NO_PC ? '<div class="card"><div id="pcInfo">Carregando…</div></div>' :
      '<div class="card"><h2 class="section-title">Endereço e PIN</h2><div class="linha">' +
      '<div class="field" style="flex:2 1 220px"><label>Endereço do computador</label><input id="sServ" placeholder="ex.: 192.168.0.10:5000" value="' + esc(DB.servidor) + '" inputmode="url" autocomplete="off"></div>' +
      '<div class="field" style="flex:1 1 100px;max-width:150px"><label>PIN</label><input id="sPin" placeholder="000000" value="' + esc(DB.pin) + '" inputmode="numeric" maxlength="6"></div></div>' +
      '<p class="mini">No computador: <b>Correção → Leitor de cartões → Usar no celular</b>. Os dois no mesmo Wi-Fi.</p></div>') +
      '<div class="card"><h2 class="section-title">Esperando para ir ao PC</h2><p class="mini" style="margin:0">' + pend.provas.length + ' prova(s) · ' + pend.correcoes.length + ' correção(ões) · ' + pend.alunos.length + ' aluno(s) novo(s) · ' + pend.removidos.length + ' aluno(s) retirado(s)/reativado(s)</p>' +
      '<div class="linha" style="margin-top:12px"><button class="btn" id="sGo">🔄 Sincronizar agora</button></div><div id="sLog" class="mini" style="margin-top:12px;white-space:pre-line"></div><div id="sDiag"></div></div>' +
      '<div class="card"><h2 class="section-title">Cópia de segurança do celular</h2><p class="mini">Guarde tudo do app num arquivo (para trocar de celular ou se precisar apagar o app).</p><div class="linha"><button class="btn sec" id="sBkp">⬇ Salvar cópia</button><button class="btn sec" id="sRest">⬆ Restaurar cópia</button><input type="file" id="sArq" accept=".json,application/json" class="oculto"></div></div>');
    if (NO_PC) api('/api/omr/info').then(function (j) {
      $('pcInfo').innerHTML = '<h2 class="section-title">Usar o celular</h2>No app <b>ELBS</b>, em Sincronizar, digite <b class="ip">' + esc(j.ip + ':' + j.porta) + '</b> e o PIN <span class="pin">' + esc(j.pin || '') + '</span>' +
        ((j.ips || []).length > 1 ? '<p class="mini">Outros endereços deste PC: ' + j.ips.slice(1).map(function (x) { return esc(x + ':' + j.porta); }).join(', ') + '</p>' : '') +
        '<p class="mini">Se o celular não conectar, rode o <b>LIBERAR_CELULAR_NO_FIREWALL.bat</b> (botão direito → Executar como administrador).</p>';
    }).catch(function () { });
    $('sGo').onclick = function () {
      if (!NO_PC) { DB.servidor = $('sServ').value.trim(); DB.pin = $('sPin').value.trim(); salvar(); }
      var lg = $('sLog'); lg.textContent = 'Procurando o computador…'; $('sDiag').innerHTML = ''; this.disabled = true; var bt = this;
      sincronizar(function (m) { lg.textContent += '\n' + m; }).then(function () { lg.textContent += '\n✓ Tudo sincronizado.'; aviso('✓ Sincronizado com o computador.'); contadores(); })
        .catch(function (e) {
          if (e.message === 'pin') { $('sDiag').innerHTML = '<div class="aviso erro"><b>PIN incorreto.</b> Confira na tela do computador.</div>'; }
          else if (e.message === 'nao_conectou') {
            $('sDiag').innerHTML = '<div class="aviso erro"><b>O celular não encontrou o computador.</b><br>' + (conexao.tentativas || []).map(function (r) { return esc(r.url) + ' → ' + esc(r.motivo); }).join('<br>') + '</div>' +
              '<ol class="passos"><li>Mesmo Wi-Fi (rede de visitantes costuma bloquear).</li><li>Sistema aberto no PC pelo INICIAR_SISTEMA.bat.</li><li>Rode o LIBERAR_CELULAR_NO_FIREWALL.bat como administrador.</li><li>Confira o endereço e a porta na tela do PC (pasta de teste = 5001).</li></ol>';
          } else $('sDiag').innerHTML = '<div class="aviso erro">Não deu certo: ' + esc(e.message) + '. Suas alterações continuam guardadas no celular.</div>';
        }).then(function () { bt.disabled = false; });
    };
    $('sBkp').onclick = function () {
      var txt = JSON.stringify(DB), nome = 'elbs_copia_' + new Date().toISOString().slice(0, 10) + '.json';
      if (NO_APP && window.AndroidLeitor.salvarArquivo) { window.AndroidLeitor.salvarArquivo(nome, txt); return; }
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = nome; a.click();
    };
    $('sRest').onclick = function () { $('sArq').click(); };
    $('sArq').onchange = function () {
      var f = this.files[0]; if (!f) return; var rd = new FileReader();
      rd.onload = function () { try { var d = JSON.parse(rd.result); if (d.versao !== 1) throw 0; perguntar('Restaurar cópia?', 'Os dados atuais do app serão trocados pelos do arquivo.', function (ok) { if (!ok) return; DB = d; salvar(); aviso('Cópia restaurada.'); ir('inicio'); }, 'Restaurar'); } catch (e) { aviso('Arquivo inválido.'); } };
      rd.readAsText(f);
    };
  };

  VIEWS.ajuda = function () {
    h(cab('Como usar', 'O ELBS funciona sozinho no celular. O computador é opcional.') +
      '<div class="card"><h2 class="section-title">1. Turmas e alunos</h2><ol class="passos"><li>Em <b>Turmas e alunos</b>, crie a turma e inclua os alunos (ou cole a lista).</li><li>Ou sincronize com o computador para trazer as turmas da Central.</li></ol></div>' +
      '<div class="card"><h2 class="section-title">2. Nova prova</h2><ol class="passos"><li>Monte por partes: ex. 8 objetivas A–E + 2 V/F + 2 discursivas.</li><li>Toque na resposta certa de cada questão (gabarito).</li><li>Salve e vá em <b>Cartões → Imprimir</b> (4 por folha, tamanho real).</li></ol></div>' +
      '<div class="card"><h2 class="section-title">3. Correção</h2><ol class="passos"><li><b>Ler cartões</b>: aponte a câmera; confira as dúvidas em amarelo e salve.</li><li>Discursivas: <b>Provas → Corrigir</b> → aluno → ✓ ou ✗.</li><li>Veja notas, média e acertos por questão em <b>Resultados</b>; exporte em CSV.</li></ol></div>' +
      '<div class="card"><h2 class="section-title">4. Computador</h2><ol class="passos"><li>No PC, abra <b>Correção → Leitor de cartões → Usar no celular</b> e anote o endereço e o PIN.</li><li>No app, <b>Sincronizar</b>: o que você fez no celular vai para o PC e o que está no PC vem para o celular.</li><li>Sem Wi-Fi, continue usando: tudo fica guardado e vai na próxima sincronização.</li></ol></div>');
  };

  // ================================================================ início
  carregar();
  contadores();
  conectar().then(function () { enviarRapido(); });
  ir(Object.keys(DB.provas).length || DB.alunos.length ? 'inicio' : 'ajuda');
  window.ELBS = { DB: function () { return DB; }, ir: ir, processar: processar, abrirRevisao: abrirRevisao, sincronizar: sincronizar, cartaoDados: cartaoDados, conexao: conexao, salvarLeitura: salvarLeitura, marcarLeitura: marcarLeitura, leitura: leitura };
})();
