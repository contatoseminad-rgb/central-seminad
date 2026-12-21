// Comprovantes de pagamento recebidos pelo WhatsApp, para a tesouraria conferir e dar baixa.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { pessoaDoContato, registrarPagamento, situacaoFinanceira } from './crm.js';
import { lancar } from './contabil.js';

const dados = arquivoJson('tesouraria', { comprovantes: [] });

export function novoComprovante({ contato, nome, leitura }) {
  const c = {
    id: novoId(),
    contato,
    nome,
    valor: leitura.valor || '',
    data: leitura.data || '',
    pagador: leitura.pagador || '',
    recebedor: leitura.recebedor || '',
    banco: leitura.banco || '',
    recebidoEm: new Date().toISOString(),
    status: 'a_conferir',
  };
  dados.get().comprovantes.push(c);
  dados.salvar();
  registrar('tesouraria', 'Comprovante recebido', `${c.valor} · ${c.data} · ${c.pagador}`, nome || contato);
  return c;
}

export function listarComprovantes(status = '') {
  return dados
    .get()
    .comprovantes.filter((c) => !status || c.status === status)
    .slice(-300)
    .reverse();
}

// Ao confirmar: se for mensalidade de um aluno do CRM, dá baixa na ficha; e lança a entrada na contabilidade.
export function marcarComprovante(id, status, { destino = '' } = {}) {
  if (!['confirmado', 'descartado', 'a_conferir'].includes(status)) throw new Error('Situação inválida.');
  const c = dados.get().comprovantes.find((x) => x.id === id);
  if (!c) throw new Error('Comprovante não encontrado.');
  const antes = c.status;
  c.status = status;
  c.conferidoEm = new Date().toISOString();
  if (status === 'confirmado' && antes !== 'confirmado') {
    const p = c.contato ? pessoaDoContato(c.contato) : null;
    const tipo = destino || (p && situacaoFinanceira(p).ativo ? 'mensalidade' : 'outro');
    c.destino = tipo;
    if (tipo === 'mensalidade' && p) {
      try {
        registrarPagamento(p.id, null, 'comprovante confirmado');
      } catch {}
    }
    const valor = Number(String(c.valor).replace(/[R$\s]/g, '').replace(/\.(?=\d{3})/g, '').replace(',', '.'));
    const m = String(c.data).match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const data = m ? `${m[3]}-${m[2]}-${m[1]}` : c.conferidoEm.slice(0, 10);
    if (valor > 0) {
      try {
        lancar({ data, descricao: `${tipo === 'mensalidade' ? 'Mensalidade' : tipo === 'livro' ? 'Livros' : 'Recebimento'} · ${c.pagador || c.nome || ''}`.trim(), valor, categoria: tipo === 'mensalidade' ? 'Mensalidades' : tipo === 'livro' ? 'Livros' : undefined, conta: c.banco || 'PIX', origem: 'comprovante', ref: c.id });
      } catch {}
    }
  }
  dados.salvar();
  registrar('tesouraria', status === 'confirmado' ? 'Baixa confirmada' : status === 'descartado' ? 'Comprovante descartado' : 'Comprovante voltou para conferir', `${c.valor} · ${c.pagador}`, c.nome || c.contato);
  return listarComprovantes();
}
