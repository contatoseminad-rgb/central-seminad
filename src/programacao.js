// Programação das aulas presenciais e cadastro de turmas, no modelo do "Calendário de programação matérias & professores".
// Turma: dia da semana, aula (1ª ou 2ª), nome (TURMA 6 – CICLO 1), e o texto que aparece no nome do grupo do WhatsApp.
// Linha da programação: mês, tipo (Matéria, Aula bônus, TCC...), matéria, dias, avaliação, professor.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

const dados = arquivoJson('programacao', {
  periodo: { nome: '', prazoFinal: '', observacao: '' },
  aulas: { 1: '19:30 às 21:00', 2: '21:30 às 22:40' },
  turmas: [],
  linhas: [],
});

export const DIAS = { segunda: 'Segunda-feira', terca: 'Terça-feira', quarta: 'Quarta-feira', quinta: 'Quinta-feira', sexta: 'Sexta-feira', sabado: 'Sábado' };
const NUM_DIA = { 1: 'segunda', 2: 'terca', 3: 'quarta', 4: 'quinta', 5: 'sexta', 6: 'sabado' };
export const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
const sem = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

export function verProgramacao() {
  return dados.get();
}

export function salvarPeriodo({ nome, prazoFinal, observacao, aula1, aula2 } = {}) {
  const d = dados.get();
  if (nome !== undefined) d.periodo.nome = String(nome).slice(0, 120);
  if (prazoFinal !== undefined) d.periodo.prazoFinal = String(prazoFinal).slice(0, 120);
  if (observacao !== undefined) d.periodo.observacao = String(observacao).slice(0, 600);
  if (aula1) d.aulas[1] = String(aula1).slice(0, 40);
  if (aula2) d.aulas[2] = String(aula2).slice(0, 40);
  dados.salvar();
  return d.periodo;
}

export function salvarTurma(t = {}) {
  const d = dados.get();
  if (!t.nome?.trim()) throw new Error('Dê o nome da turma (ex.: TURMA 6 – CICLO 1).');
  if (!DIAS[t.dia]) throw new Error(`Dia inválido. Use: ${Object.keys(DIAS).join(', ')}.`);
  const aula = Number(t.aula) === 2 ? 2 : 1;
  const campos = { nome: t.nome.trim().slice(0, 80), dia: t.dia, aula, curso: String(t.curso || '').slice(0, 80), grupo: String(t.grupo || '').trim().slice(0, 80), observacao: String(t.observacao || '').slice(0, 400), ativa: t.ativa !== false };
  let turma = t.id && d.turmas.find((x) => x.id === t.id);
  if (turma) Object.assign(turma, campos);
  else {
    turma = { id: novoId(), criada: new Date().toISOString(), ...campos };
    d.turmas.push(turma);
    registrar('academico', 'Turma criada', `${turma.nome} (${DIAS[turma.dia]}, ${aula}ª aula)`);
  }
  dados.salvar();
  return turma;
}

export function apagarTurma(id) {
  const d = dados.get();
  const t = d.turmas.find((x) => x.id === id);
  if (!t) throw new Error('Turma não encontrada.');
  d.turmas = d.turmas.filter((x) => x.id !== id);
  d.linhas = d.linhas.filter((l) => l.turmaId !== id);
  dados.salvar();
  registrar('academico', 'Turma apagada', t.nome);
  return true;
}

export function salvarLinha(l = {}) {
  const d = dados.get();
  if (!d.turmas.some((t) => t.id === l.turmaId)) throw new Error('Escolha a turma.');
  if (!l.materia?.trim()) throw new Error('Escreva a matéria.');
  const campos = {
    turmaId: l.turmaId,
    mes: sem(l.mes) || '',
    tipo: String(l.tipo || 'MATÉRIA').toUpperCase().slice(0, 30),
    materia: l.materia.trim().toUpperCase().slice(0, 80),
    dias: String(l.dias || '').slice(0, 60),
    avaliacao: String(l.avaliacao || '').slice(0, 40),
    professor: String(l.professor || '').toUpperCase().slice(0, 60),
    ano: Number(l.ano) || new Date().getFullYear(),
  };
  let linha = l.id && d.linhas.find((x) => x.id === l.id);
  if (linha) Object.assign(linha, campos);
  else {
    linha = { id: novoId(), ...campos };
    d.linhas.push(linha);
  }
  dados.salvar();
  return linha;
}

export function apagarLinha(id) {
  const d = dados.get();
  d.linhas = d.linhas.filter((x) => x.id !== id);
  dados.salvar();
  return true;
}

const ordemMes = (m) => {
  const i = MESES.findIndex((x) => sem(m).startsWith(sem(x)));
  return i < 0 ? 99 : i;
};

// Programação de um dia, agrupada por aula e turma (como no PDF)
export function programacaoDoDia(dia) {
  const d = dados.get();
  const turmas = d.turmas.filter((t) => t.dia === dia && t.ativa !== false).sort((a, b) => a.aula - b.aula || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
  return turmas.map((t) => ({ ...t, horario: d.aulas[t.aula], linhas: d.linhas.filter((l) => l.turmaId === t.id).sort((a, b) => a.ano - b.ano || ordemMes(a.mes) - ordemMes(b.mes)) }));
}

const diasDaLinha = (l) => (String(l.dias).match(/\d{1,2}/g) || []).map(Number);

// O que cada turma tem numa data (para o lembrete de aula)
export function aulasNaData(dataISO) {
  const dt = new Date(`${dataISO}T12:00:00`);
  const dia = NUM_DIA[dt.getDay()];
  const mes = MESES[dt.getMonth()];
  const diaMes = dt.getDate();
  return programacaoDoDia(dia).map((t) => {
    const hoje = t.linhas.filter((l) => l.ano === dt.getFullYear() && sem(l.mes).includes(sem(mes)) && (diasDaLinha(l).includes(diaMes) || Number(String(l.avaliacao).match(/\d{1,2}/)?.[0]) === diaMes));
    return { turma: t, hoje: hoje.map((l) => ({ ...l, ehAvaliacao: Number(String(l.avaliacao).match(/\d{1,2}/)?.[0]) === diaMes })) };
  });
}

// Turma(s) de um grupo do WhatsApp, pelo texto cadastrado em "grupo"
export function turmasDoGrupo(nomeGrupo) {
  const g = sem(nomeGrupo);
  return dados.get().turmas.filter((t) => t.ativa !== false && t.grupo && g.includes(sem(t.grupo)));
}

// Próximas datas de uma disciplina (para o aviso de DP), a partir de hoje
export function proximasDatasDaMateria(materia) {
  const alvo = sem(materia);
  const hoje = new Date();
  const d = dados.get();
  const achados = [];
  for (const l of d.linhas) {
    if (!sem(l.materia).includes(alvo) && !alvo.includes(sem(l.materia))) continue;
    const t = d.turmas.find((x) => x.id === l.turmaId);
    const m = ordemMes(l.mes);
    if (m === 99) continue;
    for (const dia of diasDaLinha(l)) {
      const quando = new Date(l.ano, m, dia, 19, 30);
      if (quando >= hoje) achados.push({ quando, texto: `${String(dia).padStart(2, '0')}/${String(m + 1).padStart(2, '0')} (${DIAS[t?.dia] || ''}, ${t?.aula || 1}ª aula, ${d.aulas[t?.aula || 1]}, ${t?.nome || ''}, prof. ${l.professor || 'a definir'})` });
    }
  }
  achados.sort((a, b) => a.quando - b.quando);
  return achados.slice(0, 4).map((x) => x.texto);
}

// Texto curto da programação para o atendente responder alunos
export function resumoProgramacao(dia = '') {
  const d = dados.get();
  const dias = dia ? [dia] : Object.keys(DIAS);
  const out = [];
  if (d.periodo.nome) out.push(`Período: ${d.periodo.nome}${d.periodo.prazoFinal ? ` · prazo final de trabalhos: ${d.periodo.prazoFinal}` : ''}`);
  for (const k of dias) {
    const turmas = programacaoDoDia(k);
    if (!turmas.length) continue;
    out.push(`\n${DIAS[k].toUpperCase()}`);
    for (const t of turmas) {
      out.push(`${t.aula}ª aula (${t.horario}) · ${t.nome}${t.curso ? ' · ' + t.curso : ''}`);
      for (const l of t.linhas) out.push(`  ${l.mes}/${l.ano}: ${l.tipo === 'MATÉRIA' ? '' : l.tipo + ' '}${l.materia}${l.dias ? ' · dias ' + l.dias : ''}${l.avaliacao ? ' · avaliação ' + l.avaliacao : ''}${l.professor ? ' · prof. ' + l.professor : ''}`);
    }
  }
  return out.join('\n') || 'Nenhuma programação cadastrada.';
}

// Importa várias turmas e linhas de uma vez (usado pelo Claude para cadastrar a partir do PDF)
export function importarProgramacao({ periodo, turmas = [] } = {}) {
  if (periodo) salvarPeriodo(periodo);
  let nT = 0;
  let nL = 0;
  for (const t of turmas) {
    const existente = dados.get().turmas.find((x) => x.dia === t.dia && Number(x.aula) === Number(t.aula || 1) && sem(x.nome) === sem(t.nome));
    const turma = salvarTurma({ ...t, id: existente?.id });
    if (!existente) nT++;
    for (const l of t.linhas || []) {
      const ja = dados.get().linhas.find((x) => x.turmaId === turma.id && sem(x.mes) === sem(l.mes) && sem(x.materia) === sem(l.materia) && x.ano === (Number(l.ano) || new Date().getFullYear()));
      salvarLinha({ ...l, id: ja?.id, turmaId: turma.id });
      if (!ja) nL++;
    }
  }
  registrar('academico', 'Programação importada', `${nT} turma(s) nova(s), ${nL} linha(s) nova(s)`);
  return { turmasNovas: nT, linhasNovas: nL };
}
