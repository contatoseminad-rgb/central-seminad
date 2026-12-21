// Rotinas acadêmicas semanais:
// 1) Presencial: segunda, quinta e sábado, lembra cada aluno dos grupos daquele dia que hoje tem aula.
// 2) EAD: toda segunda, chama com carinho quem está há mais de N dias sem acessar (precisa do endpoint do TI).
// 3) DP: uma vez por semana, olha o boletim de quem está nos grupos presenciais e avisa da disciplina reprovada,
//    com a data em que ela volta segundo a programação (PDF da biblioteca de documentos).
import Anthropic from '@anthropic-ai/sdk';
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';
import { modoDe, ajustes } from './funcoes.js';
import { agoraSP } from './horarios.js';
import { listarGrupos } from './whatsapp.js';
import { sistemaLigado, alunoPeloTelefone, notas, listarAlunos, ultimoAcesso } from './sistema.js';
import { enfileirar } from './envios.js';
import { criarAprovacao, encaminharAoDiretor } from './filas.js';
import { listarDocumentos, lerDocumento } from './documentos.js';
import { valorConexao } from './conexoes.js';
import { listarEquipe } from './equipe.js';
import { turmasDoGrupo, aulasNaData, proximasDatasDaMateria } from './programacao.js';

const NOMES_DIA = { 0: 'domingo', 1: 'segunda-feira', 2: 'terça-feira', 3: 'quarta-feira', 4: 'quinta-feira', 5: 'sexta-feira', 6: 'sábado' };
const sem = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const so = (t) => String(t || '').replace(/\D/g, '');
const chaveTel = (t) => {
  let d = so(t);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null;
};

const estado = arquivoJson('academico', {
  config: {
    diasAula: { 1: ['SEGUNDA'], 4: ['QUINTA'], 6: ['SABADO'] }, // palavra do nome do grupo para cada dia da semana
    horaLembrete: 9, // hora do lembrete de aula presencial
    horaRotinas: 10, // hora das rotinas de segunda (EAD ausentes e DP)
    diasAusencia: 10,
    diaDP: 1, // segunda
  },
  marcas: { presencial: '', ausentes: '', dp: '', avisoTI: '' },
  dpAvisados: {}, // "alunoId:disciplina" -> data do aviso
});

export function configAcademico() {
  return estado.get().config;
}

export function salvarConfigAcademico(c = {}) {
  const cfg = estado.get().config;
  for (const k of ['horaLembrete', 'horaRotinas', 'diasAusencia', 'diaDP']) if (c[k] !== undefined && Number.isFinite(Number(c[k]))) cfg[k] = Number(c[k]);
  if (c.diasAula && typeof c.diasAula === 'object') {
    cfg.diasAula = {};
    for (const [d, palavras] of Object.entries(c.diasAula)) {
      const l = (Array.isArray(palavras) ? palavras : String(palavras).split(',')).map(sem).map((x) => x.trim()).filter(Boolean);
      if (l.length) cfg.diasAula[d] = l;
    }
  }
  estado.salvar();
  return cfg;
}

// Equipe e Diretor não recebem lembretes de aluno
function numerosDaCasa() {
  const s = new Set();
  const d = chaveTel(ajustes().whatsappDiretor);
  if (d) s.add(d);
  for (const m of listarEquipe()) {
    const k = chaveTel(m.whatsapp || m.telefone);
    if (k) s.add(k);
  }
  return s;
}

// Grupos presenciais de um dia da semana (pelo nome do grupo)
export async function gruposDoDia(dia, { novo = false } = {}) {
  const palavras = configAcademico().diasAula[dia] || [];
  if (!palavras.length) return [];
  const grupos = await listarGrupos({ novo });
  return grupos.filter((g) => palavras.some((p) => sem(g.nome).includes(p)));
}

export async function todosGruposPresenciais() {
  const dias = Object.keys(configAcademico().diasAula);
  const vistos = new Map();
  for (const d of dias) for (const g of await gruposDoDia(Number(d))) vistos.set(g.id, { ...g, dia: Number(d) });
  return [...vistos.values()];
}

function entregar(funcao, itens, origem) {
  if (!itens.length) return 0;
  if (modoDe(funcao) === 'rascunho') {
    for (const it of itens) criarAprovacao({ funcao, departamento: 'academico', contato: it.destino, nome: it.nome, texto: it.texto, motivo: origem });
    return itens.length;
  }
  enfileirar(itens, origem);
  return itens.length;
}

// ---------- 1) Lembrete de aula presencial ----------
export async function previaLembretePresencial(dia = agoraSP().dia) {
  const grupos = await gruposDoDia(dia, { novo: true });
  const casa = numerosDaCasa();
  const porPessoa = new Map();
  // O que cada turma tem hoje, pela programação cadastrada (Programação de aulas)
  const hoje = aulasNaData(agoraSP().data);
  const descreverGrupo = (nomeGrupo) => {
    const ts = turmasDoGrupo(nomeGrupo);
    if (!ts.length) return nomeGrupo;
    return ts
      .map((t) => {
        const h = hoje.find((x) => x.turma.id === t.id);
        const oque = h?.hoje?.length ? h.hoje.map((l) => `${l.ehAvaliacao ? 'avaliação de ' : ''}${l.materia}${l.professor ? ' com o(a) prof. ' + l.professor : ''}`).join(' e ') : '';
        return `${t.nome} (${t.aula}ª aula, ${h?.turma?.horario || ''})${oque ? ': ' + oque : ''}`;
      })
      .join(' e ');
  };
  for (const g of grupos) {
    for (const p of g.participantes) {
      const k = chaveTel(p.telefone) || p.jid;
      if (casa.has(k)) continue;
      if (!porPessoa.has(k)) porPessoa.set(k, { destino: p.jid, telefone: p.telefone, grupos: [] });
      porPessoa.get(k).grupos.push(descreverGrupo(g.nome));
    }
  }
  const itens = [];
  for (const x of porPessoa.values()) {
    const al = sistemaLigado() && x.telefone ? await alunoPeloTelefone(x.telefone) : null;
    const primeiro = (al?.nome || '').split(' ')[0];
    const ola = primeiro ? `Olá, ${primeiro}!` : 'Olá!';
    const aulas = x.grupos.length > 1 ? `Hoje você tem: ${x.grupos.join('; e depois ')}.` : `Hoje você tem: ${x.grupos[0]}.`;
    const texto = `${ola} Passando para lembrar que hoje, ${NOMES_DIA[dia]}, tem aula presencial no SEMINAD. ${aulas} Contamos com a sua presença. Deus abençoe!`;
    itens.push({ destino: x.destino, nome: al?.nome || x.telefone || '', texto });
  }
  return { dia: NOMES_DIA[dia], grupos: grupos.map((g) => g.nome), total: itens.length, itens };
}

async function lembretePresencial() {
  const { dia, hora, data } = agoraSP();
  const c = configAcademico();
  if (!c.diasAula[dia] || hora < c.horaLembrete || estado.get().marcas.presencial === data) return;
  estado.get().marcas.presencial = data;
  estado.salvar();
  const p = await previaLembretePresencial(dia);
  const n = entregar('academico.presencial', p.itens, `Lembrete de aula presencial (${p.dia})`);
  registrar('academico', 'Lembretes de aula preparados', `${n} aluno(s) · ${p.grupos.join(', ') || 'nenhum grupo encontrado'}`);
}

// ---------- 2) EAD: alunos ausentes ----------
export async function previaAusentesEAD() {
  const c = configAcademico();
  const alunos = await listarAlunos({ tipo: 'seminad_ead' });
  const agora = Date.now();
  const itens = [];
  for (const a of alunos) {
    if (a.ativo === false || a.suspenso) continue;
    const u = ultimoAcesso(a);
    if (!u || !a.telefone) continue;
    const dias = Math.floor((agora - u.getTime()) / 86400e3);
    if (dias <= c.diasAusencia) continue;
    let tel = so(a.telefone);
    if (tel.length <= 11) tel = '55' + tel;
    const primeiro = (a.nome || '').split(' ')[0];
    const texto = `Olá, ${primeiro}! Aqui é da secretaria do SEMINAD. Estamos sentindo a sua falta nos estudos: faz ${dias} dias que você não acessa a plataforma. Sabemos que a rotina aperta, mas sua formação é importante para o Reino. Que tal separar um tempinho hoje para assistir à próxima aula? Se precisar de ajuda com o acesso, é só responder aqui. Deus abençoe!`;
    itens.push({ destino: tel, nome: a.nome, texto, dias });
  }
  return { total: itens.length, itens };
}

async function ausentesEAD() {
  const { dia, hora, data } = agoraSP();
  const c = configAcademico();
  if (dia !== 1 || hora < c.horaRotinas || estado.get().marcas.ausentes === data) return;
  estado.get().marcas.ausentes = data;
  estado.salvar();
  try {
    const p = await previaAusentesEAD();
    const n = entregar('academico.ausentes', p.itens, 'Aluno EAD ausente');
    registrar('academico', 'Alunos EAD ausentes', `${n} aluno(s) chamados`);
  } catch (e) {
    registrar('academico', 'Rotina EAD não rodou', e.message);
    if (e.codigo === 'precisa_ti' && estado.get().marcas.avisoTI !== data) {
      estado.get().marcas.avisoTI = data;
      estado.salvar();
      encaminharAoDiretor({ departamento: 'academico', contato: ajustes().whatsappDiretor || 'diretor', nome: 'Rotina EAD', resumo: 'A rotina de alunos EAD ausentes precisa que o TI crie no sistema a lista de alunos com a data do último acesso.' });
    }
  }
}

// ---------- 3) DP pelo boletim + programação ----------
let clienteCache = { k: null, c: null };
function cliente() {
  const k = valorConexao('claude', 'chave');
  if (!k) return null;
  if (clienteCache.k !== k) clienteCache = { k, c: new Anthropic({ apiKey: k }) };
  return clienteCache.c;
}

// Lê a programação (PDF ou imagem) e devolve as datas de cada disciplina pedida
export async function datasNaProgramacao(disciplinas) {
  const docs = [...listarDocumentos('programacao'), ...listarDocumentos('escala')];
  const cl = cliente();
  if (!docs.length || !cl || !disciplinas.length) return {};
  const conteudo = [];
  for (const d of docs.slice(-2)) {
    const arq = lerDocumento(d.id);
    const b64 = arq.buffer.toString('base64');
    if (arq.mimetype === 'application/pdf') conteudo.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } });
    else conteudo.push({ type: 'image', source: { type: 'base64', media_type: arq.mimetype, data: b64 } });
  }
  conteudo.push({
    type: 'text',
    text: `Hoje é ${agoraSP().data}. Na programação de aulas do SEMINAD acima, encontre a(s) próxima(s) data(s) e horário de cada disciplina desta lista: ${JSON.stringify(disciplinas)}. Responda SOMENTE um JSON no formato {"Nome da disciplina": "texto curto com data, dia da semana, horário e turma"}; use "" quando a disciplina não aparecer. Não invente.`,
  });
  try {
    const r = await cl.messages.create({ model: ajustes().modelo || 'claude-sonnet-5-5', max_tokens: 1500, messages: [{ role: 'user', content: conteudo }] });
    const t = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  } catch (e) {
    registrar('academico', 'Leitura da programação falhou', e.message);
    return {};
  }
}

function reprovadas(boletim) {
  const out = [];
  for (const c of boletim?.courses || []) {
    for (const m of c.modules || []) {
      for (const r of m.rows || []) {
        if (r.status_variant === 'danger' || /reprov/i.test(r.status_label || '')) out.push({ curso: c.title, disciplina: m.title?.replace(/^M[oó]dulo\s*\d+\s*[—-]\s*/i, '') || r.title, avaliacao: r.title });
      }
    }
  }
  const unicas = new Map(out.map((x) => [x.disciplina, x]));
  return [...unicas.values()];
}

export async function previaDP() {
  if (!sistemaLigado()) throw new Error('O Sistema SEMINAD não está conectado.');
  const grupos = await todosGruposPresenciais();
  const casa = numerosDaCasa();
  const tels = new Map();
  for (const g of grupos) for (const p of g.participantes) if (p.telefone && !casa.has(chaveTel(p.telefone))) tels.set(chaveTel(p.telefone), p);
  const casos = [];
  for (const p of tels.values()) {
    const al = await alunoPeloTelefone(p.telefone);
    if (!al) continue;
    let b;
    try {
      b = await notas(al.id);
    } catch {
      continue;
    }
    for (const r of reprovadas(b)) casos.push({ aluno: al, destino: p.jid, ...r });
  }
  const avisados = estado.get().dpAvisados;
  const novos = casos.filter((c) => !avisados[`${c.aluno.id}:${c.disciplina}`] || Date.now() - avisados[`${c.aluno.id}:${c.disciplina}`] > 28 * 86400e3);
  const disciplinas = [...new Set(novos.map((c) => c.disciplina))];
  const datas = {};
  for (const d of disciplinas) {
    const prox = proximasDatasDaMateria(d);
    if (prox.length) datas[d] = prox.join('; ');
  }
  const faltam = disciplinas.filter((d) => !datas[d]);
  if (faltam.length) Object.assign(datas, await datasNaProgramacao(faltam));
  const itens = novos.map((c) => {
    const primeiro = (c.aluno.nome || '').split(' ')[0];
    const quando = datas[c.disciplina];
    const texto = quando
      ? `Olá, ${primeiro}! Aqui é da secretaria do SEMINAD. Consta no seu boletim que a disciplina ${c.disciplina} ficou em dependência (DP). Boa notícia: pela programação, ela será oferecida em ${quando}. Programe-se para participar e regularizar. Qualquer dúvida, estamos aqui. Deus abençoe!`
      : `Olá, ${primeiro}! Aqui é da secretaria do SEMINAD. Consta no seu boletim que a disciplina ${c.disciplina} ficou em dependência (DP). Assim que ela estiver na programação de aulas, avisaremos a data para você regularizar. Qualquer dúvida, estamos aqui. Deus abençoe!`;
    return { destino: c.destino, nome: c.aluno.nome, texto, chave: `${c.aluno.id}:${c.disciplina}`, disciplina: c.disciplina, quando: quando || '' };
  });
  return { alunosVerificados: tels.size, total: itens.length, itens };
}

async function rotinaDP() {
  const { dia, hora, data } = agoraSP();
  const c = configAcademico();
  if (dia !== c.diaDP || hora < c.horaRotinas || estado.get().marcas.dp === data) return;
  estado.get().marcas.dp = data;
  estado.salvar();
  const p = await previaDP();
  for (const it of p.itens) estado.get().dpAvisados[it.chave] = Date.now();
  estado.salvar();
  const n = entregar('academico.dp', p.itens.map(({ destino, nome, texto }) => ({ destino, nome, texto })), 'Aviso de DP');
  registrar('academico', 'Avisos de DP', `${n} aviso(s) · ${p.alunosVerificados} aluno(s) verificados`);
}

// Chamado a cada minuto pelo agendador
export async function rodadaAcademica() {
  if (modoDe('academico.presencial') !== 'desligado') await lembretePresencial().catch((e) => registrar('academico', 'Lembrete presencial falhou', e.message));
  if (modoDe('academico.ausentes') !== 'desligado') await ausentesEAD().catch((e) => registrar('academico', 'Rotina EAD falhou', e.message));
  if (modoDe('academico.dp') !== 'desligado') await rotinaDP().catch((e) => registrar('academico', 'Rotina de DP falhou', e.message));
}
