// Régua de cobrança das mensalidades, com base no CRM.
// Lembretes: 3 dias antes, no dia, 3 e 10 dias depois. No limite de parcelas em atraso, oferece conversa com o Diretor.
// Só em dias e horários permitidos. Mensalidades são pagas sempre pelo sistema do SEMINAD (Stripe ou Asaas).
import { arquivoJson } from './dados.js';
import { todasPessoas, situacaoFinanceira, anotar } from './crm.js';
import { modoDe } from './funcoes.js';
import { podeEnviarAgora, agoraSP } from './horarios.js';
import { criarAprovacao, encaminharAoDiretor, contatoComDiretor } from './filas.js';
import { registrar } from './registro.js';
import { sistemaLigado, todosPendentes, gerarLink } from './sistema.js';

const cfg = arquivoJson('cobranca', {
  limiteParcelas: 2,
  linkPagamento: 'https://seminad20-production.up.railway.app/login',
  maxPorRodada: 5,
});

export function configCobranca() {
  return cfg.get();
}
export function salvarConfigCobranca(p = {}) {
  const c = cfg.get();
  if (Number(p.limiteParcelas) >= 1) c.limiteParcelas = Math.min(Number(p.limiteParcelas), 12);
  if (typeof p.linkPagamento === 'string' && /^https?:\/\//.test(p.linkPagamento)) c.linkPagamento = p.linkPagamento.slice(0, 500);
  if (Number(p.maxPorRodada) >= 1) c.maxPorRodada = Math.min(Number(p.maxPorRodada), 30);
  cfg.salvar();
  registrar('tesouraria', 'Régua de cobrança ajustada', `limite ${c.limiteParcelas} parcelas`);
  return c;
}

const dias = (a, b) => Math.round((new Date(a + 'T12:00:00-03:00') - new Date(b + 'T12:00:00-03:00')) / 86400e3);
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => iso.split('-').reverse().join('/');

// Qual mensagem cabe a esta pessoa hoje (ou nenhuma)
export function passoDaRegua(p, hoje = agoraSP().data) {
  const sf = situacaoFinanceira(p);
  if (!sf.ativo) return null;
  const c = cfg.get();
  const primeiro = (p.nome || '').split(' ')[0];
  const ola = `Olá${primeiro ? ', ' + primeiro : ''}!`;
  const link = c.linkPagamento;
  if (sf.atrasadas >= c.limiteParcelas) {
    return {
      etapa: `limite-${sf.atrasadas}`,
      mes: sf.maisAntiga.mes,
      encaminhar: true,
      texto: `${ola} Aqui é da secretaria do SEMINAD. Consta em aberto ${sf.atrasadas} mensalidades. Sabemos que imprevistos acontecem, e o Prof. Isaías gostaria de conversar com você para encontrarmos juntos o melhor caminho. Podemos agendar um horário com ele, presencial ou virtual?`,
    };
  }
  if (sf.atrasadas >= 1) {
    const atraso = dias(hoje, sf.maisAntiga.vencimento);
    const etapa = atraso >= 10 ? 'd+10' : atraso >= 3 ? 'd+3' : null;
    if (!etapa) return null;
    const textos = {
      'd+3': `${ola} Não identificamos ainda o pagamento da mensalidade de ${brl(sf.valor)}, vencida em ${dataBR(sf.maisAntiga.vencimento)}. Você pode pagar pela área do aluno: ${link}. Se já pagou, é só mandar o comprovante por aqui.`,
      'd+10': `${ola} A mensalidade de ${brl(sf.valor)}, vencida em ${dataBR(sf.maisAntiga.vencimento)}, continua em aberto. Se estiver passando por alguma dificuldade, conte para nós: estamos aqui para ajudar. O pagamento pode ser feito pela área do aluno: ${link}.`,
    };
    return { etapa, mes: sf.maisAntiga.mes, texto: textos[etapa] };
  }
  if (sf.venceHoje) {
    return { etapa: 'd0', mes: sf.mesEmAberto, texto: `${ola} Passando para lembrar que a mensalidade de ${brl(sf.valor)} vence hoje (${dataBR(sf.proximoVencimento)}). Você pode pagar pela área do aluno: ${link}. Se já pagou, desconsidere esta mensagem.` };
  }
  const falta = dias(sf.proximoVencimento, hoje);
  if (falta === 3) {
    return {
      etapa: 'd-3',
      mes: sf.mesEmAberto,
      texto: `${ola} Um lembrete amigo: sua mensalidade de ${brl(sf.valor)} vence em ${dataBR(sf.proximoVencimento)}. O pagamento é pela área do aluno: ${link}. Bons estudos! Estude a Bíblia com propósito.`,
    };
  }
  return null;
}

export async function previaCobranca() {
  if (sistemaLigado()) return (await planoDoSistema()).map(({ nome, telefone, etapa, texto }) => ({ nome, telefone, etapa, texto }));
  const hoje = agoraSP().data;
  return todasPessoas()
    .filter((p) => p.tipo === 'aluno')
    .map((p) => ({ p, passo: passoDaRegua(p, hoje) }))
    .filter((x) => x.passo && !(x.p.cobranca?.mes === x.passo.mes && x.p.cobranca?.enviados?.includes(x.passo.etapa)))
    .map(({ p, passo }) => ({ id: p.id, nome: p.nome, telefone: p.telefone, etapa: passo.etapa, texto: passo.texto }));
}

export async function rodarCobranca(enviar) {
  const modo = modoDe('tesouraria.cobranca');
  if (modo === 'desligado' || !podeEnviarAgora()) return 0;
  if (sistemaLigado()) return rodarCobrancaSistema(enviar, modo);
  const hoje = agoraSP().data;
  let feitos = 0;
  for (const p of todasPessoas()) {
    if (feitos >= cfg.get().maxPorRodada) break;
    if (p.tipo !== 'aluno' || (!p.contato && !p.telefone)) continue;
    const destino = p.contato || p.telefone;
    if (p.contato && contatoComDiretor(p.contato)) continue;
    const passo = passoDaRegua(p, hoje);
    if (!passo) continue;
    p.cobranca ||= { mes: null, enviados: [] };
    if (p.cobranca.mes !== passo.mes) p.cobranca = { mes: passo.mes, enviados: [] };
    if (p.cobranca.enviados.includes(passo.etapa)) continue;
    p.cobranca.enviados.push(passo.etapa);
    feitos++;
    if (modo === 'rascunho') {
      criarAprovacao({ funcao: 'tesouraria.cobranca', departamento: 'tesouraria', contato: destino, nome: p.nome, texto: passo.texto, motivo: `Cobrança ${passo.etapa}${passo.encaminhar ? ' (limite de atraso: oferecer conversa com o Diretor)' : ''}` });
    } else {
      await enviar(destino, passo.texto);
      registrar('tesouraria', `Cobrança enviada (${passo.etapa})`, passo.texto.slice(0, 120), p.nome || destino);
      if (passo.encaminhar && p.contato) encaminharAoDiretor({ departamento: 'tesouraria', contato: p.contato, nome: p.nome, resumo: `Mensalidades em atraso: oferecida conversa com o Diretor` });
    }
    anotar(p.id, `Régua de cobrança: ${passo.etapa} (${modo === 'rascunho' ? 'rascunho para aprovar' : 'enviada'}).`);
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return feitos;
}

// ---------- Régua pelo Sistema SEMINAD (parcelas reais, link Stripe/Asaas) ----------
const enviados = arquivoJson('cobranca-sistema', { parcelas: {}, ultimaLeitura: 0 });
let plano = { t: 0, itens: [] };

function etapaDaParcela(venc, hoje, atrasadasDoAluno, limite) {
  const d = dias(hoje, venc);
  if (atrasadasDoAluno >= limite && d >= 0) return `limite-${atrasadasDoAluno}`;
  if (d === -3) return 'd-3';
  if (d === 0) return 'd0';
  if (d >= 10) return 'd+10';
  if (d >= 3) return 'd+3';
  return null;
}

async function planoDoSistema() {
  if (Date.now() - plano.t < 25 * 60000) return plano.itens; // lê o sistema no máximo a cada 25 min
  const hoje = agoraSP().data;
  const c = cfg.get();
  const lista = await todosPendentes('all');
  const porAluno = new Map();
  for (const p of lista) {
    if (!p.aluno?.telefone) continue;
    const k = p.aluno.id;
    if (!porAluno.has(k)) porAluno.set(k, { aluno: p.aluno, parcelas: [] });
    porAluno.get(k).parcelas.push(p);
  }
  const itens = [];
  for (const { aluno, parcelas } of porAluno.values()) {
    parcelas.sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    const atrasadas = parcelas.filter((p) => p.status === 'overdue' || dias(hoje, p.due_date) > 0).length;
    const alvo = parcelas[0];
    const etapa = etapaDaParcela(alvo.due_date, hoje, atrasadas, c.limiteParcelas);
    if (!etapa) continue;
    const ja = enviados.get().parcelas[alvo.id] || [];
    if (ja.includes(etapa)) continue;
    const primeiro = (aluno.nome || '').split(' ')[0];
    const ola = `Olá${primeiro ? ', ' + primeiro : ''}!`;
    const venc = alvo.due_date.split('-').reverse().join('/');
    const textos = {
      'd-3': `${ola} Um lembrete amigo: a ${alvo.title} de ${alvo.amount_display} vence em ${venc}. LINK Bons estudos! Estude a Bíblia com propósito.`,
      d0: `${ola} Passando para lembrar que a ${alvo.title} de ${alvo.amount_display} vence hoje (${venc}). LINK Se já pagou, desconsidere esta mensagem.`,
      'd+3': `${ola} Ainda não identificamos o pagamento da ${alvo.title} de ${alvo.amount_display}, vencida em ${venc}. LINK Se já pagou, é só mandar o comprovante por aqui.`,
      'd+10': `${ola} A ${alvo.title} de ${alvo.amount_display}, vencida em ${venc}, continua em aberto. Se estiver passando por alguma dificuldade, conte para nós: estamos aqui para ajudar. LINK`,
    };
    const texto = etapa.startsWith('limite')
      ? `${ola} Aqui é da secretaria do SEMINAD. Constam ${atrasadas} parcelas em aberto. Sabemos que imprevistos acontecem, e o Prof. Isaías gostaria de conversar com você para encontrarmos juntos o melhor caminho. Podemos agendar um horário com ele, presencial ou virtual?`
      : textos[etapa];
    let tel = so(aluno.telefone);
    if (tel.length <= 11) tel = '55' + tel;
    itens.push({ alunoId: aluno.id, parcelaId: alvo.id, nome: aluno.nome, telefone: tel, contato: `${tel}@s.whatsapp.net`, etapa, texto, encaminhar: etapa.startsWith('limite') });
  }
  plano = { t: Date.now(), itens };
  return itens;
}

const so = (t) => String(t || '').replace(/\D/g, '');

async function rodarCobrancaSistema(enviar, modo) {
  const itens = await planoDoSistema();
  let feitos = 0;
  for (const it of itens) {
    if (feitos >= cfg.get().maxPorRodada) break;
    const reg = (enviados.get().parcelas[it.parcelaId] ||= []);
    if (reg.includes(it.etapa)) continue;
    if (contatoComDiretor(it.contato)) continue;
    reg.push(it.etapa);
    enviados.salvar();
    feitos++;
    let link = '';
    if (!it.encaminhar) {
      if (modoDe('tesouraria.links') !== 'desligado') {
        try {
          link = `Pague por Pix aqui: ${await gerarLink(it.alunoId, it.parcelaId, 'pix')}. Se preferir boleto ou cartão, é só me dizer.`;
        } catch {
          link = `Você pode pagar pela área do aluno: ${cfg.get().linkPagamento}.`;
        }
      } else link = `Você pode pagar pela área do aluno: ${cfg.get().linkPagamento}.`;
    }
    const texto = it.texto.replace('LINK', link).replace(/\s+$/, '');
    if (modo === 'rascunho') {
      criarAprovacao({ funcao: 'tesouraria.cobranca', departamento: 'tesouraria', contato: it.contato, nome: it.nome, texto, motivo: `Cobrança ${it.etapa}${it.encaminhar ? ' (limite: oferecer conversa com o Diretor)' : ''}` });
    } else {
      try {
        await enviar(it.contato, texto);
        registrar('tesouraria', `Cobrança enviada (${it.etapa})`, texto.slice(0, 120), it.nome);
        if (it.encaminhar) encaminharAoDiretor({ departamento: 'tesouraria', contato: it.contato, nome: it.nome, resumo: 'Parcelas em atraso no sistema: oferecida conversa com o Diretor' });
      } catch (e) {
        registrar('tesouraria', 'Cobrança não enviada', e.message, it.nome);
      }
    }
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  plano.itens = plano.itens.filter((x) => !(enviados.get().parcelas[x.parcelaId] || []).includes(x.etapa));
  return feitos;
}
