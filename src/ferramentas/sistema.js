import { z } from 'zod';
import { sistemaLigado, alunoDoWhatsapp, pendentes, todosPendentes, notas, financeiro, gerarLink, resumoAluno, resumoNotas, resumoFinanceiro } from '../sistema.js';
import { modoDe } from '../funcoes.js';

export default {
  nome: 'sistema_seminad',
  titulo: 'Sistema SEMINAD (alunos, notas e mensalidades)',
  descricao:
    'Consulta o Sistema SEMINAD para a pessoa da conversa, identificada pelo número do WhatsApp (contato exatamente como veio da lista). acao=aluno (cadastro e cursos), notas (boletim), financeiro (parcelas em aberto com valores por forma de pagamento), link (gera o link de pagamento de uma parcela: parcela_id e forma pix, boleto ou card). acao=pendentes (só para o Diretor, sem contato) lista todas as parcelas em aberto do sistema (situacao overdue, due ou all; bruto=true mostra a resposta original da API). Mensalidades e inscrições são pagas sempre por este link. Nunca diga que um pagamento foi confirmado.',
  parametros: { acao: z.enum(['aluno', 'notas', 'financeiro', 'link', 'pendentes']), contato: z.string().optional(), situacao: z.enum(['overdue', 'due', 'all']).optional(), bruto: z.boolean().optional(), parcela_id: z.number().optional(), forma: z.enum(['pix', 'boleto', 'card']).optional() },
  async executar(a) {
    if (!sistemaLigado()) return { aviso: 'O Sistema SEMINAD não está conectado.' };
    if (['aluno', 'notas'].includes(a.acao) && modoDe('academico.consultas') === 'desligado') return { aviso: 'Consulta ao sistema desligada pelo Diretor.' };
    if (['financeiro', 'link'].includes(a.acao) && modoDe('tesouraria.links') === 'desligado') return { aviso: 'Links de pagamento desligados pelo Diretor. Oriente a pagar pela área do aluno.' };
    if (a.acao === 'pendentes') {
      const st = a.situacao || 'all';
      if (a.bruto) return await pendentes({ status: st, page: 1, page_size: 100 });
      const lista = await todosPendentes(st);
      return { total: lista.length, parcelas: lista.map((p) => ({ aluno: p.aluno?.nome, alunoId: p.aluno?.id, telefone: p.aluno?.telefone, parcela: p.title, parcelaId: p.id, situacao: p.status, valor: p.amount_display, vencimento: String(p.due_date || '').split('-').reverse().join('/') })) };
    }
    if (!a.contato) return { erro: 'Informe o contato.' };
    const al = await alunoDoWhatsapp(a.contato);
    if (!al) return { naoEncontrado: true, aviso: 'Não há cadastro no sistema com o número deste WhatsApp. Peça que confirme com a secretaria.' };
    if (a.acao === 'aluno') return resumoAluno(al);
    if (a.acao === 'notas') return resumoNotas(await notas(al.id));
    if (a.acao === 'financeiro') return resumoFinanceiro(await financeiro(al.id));
    const f = await financeiro(al.id);
    if (!(f.open_installments || []).some((p) => p.id === Number(a.parcela_id))) return { erro: 'Essa parcela não está em aberto para esta pessoa.' };
    return { ok: true, link: await gerarLink(al.id, a.parcela_id, a.forma || 'pix') };
  },
};
