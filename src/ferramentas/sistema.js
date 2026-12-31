import { z } from 'zod';
import { sistemaLigado, alunoDoWhatsapp, buscarAluno, pendentes, todosPendentes, notas, financeiro, gerarLink, resumoAluno, resumoNotas, resumoFinanceiro, api, listarAlunos } from '../sistema.js';
import { registrar } from '../registro.js';
import { modoDe } from '../funcoes.js';

export default {
  nome: 'sistema_seminad',
  titulo: 'Sistema SEMINAD (alunos, notas e mensalidades)',
  descricao:
    'Consulta o Sistema SEMINAD para a pessoa da conversa, identificada pelo número do WhatsApp (contato exatamente como veio da lista). acao=aluno (cadastro e cursos), notas (boletim), financeiro (parcelas em aberto com valores por forma de pagamento), link (gera o link de pagamento de uma parcela: parcela_id e forma pix, boleto ou card). acao=pendentes (só para o Diretor, sem contato) lista todas as parcelas em aberto do sistema (situacao overdue, due ou all; bruto=true mostra a resposta original da API). acao=lista_alunos (só para o Diretor) devolve todos os alunos ativos com nome, e-mail, telefone e modalidade; situacao não se aplica. Mensalidades e inscrições são pagas sempre por este link. Nunca diga que um pagamento foi confirmado. AÇÕES DO DIRETOR (só com ordem expressa dele e depois de mostrar o que será feito e receber o "sim"): planos (lista planos e todas as parcelas), dar_baixa (parcela_id, justificativa, abonar), alterar_parcela (parcela_id, justificativa e valor, vencimento AAAA-MM-DD e/ou provedor stripe|asaas), criar_parcela (plano_id, valor, vencimento, justificativa, titulo), congelar (plano_id, meses, a_partir_de AAAA-MM-DD, justificativa). Nessas ações o aluno pode ser indicado por contato, ou por identificador (CPF, e-mail, código do sistema ou nome).',
  parametros: { acao: z.enum(['aluno', 'notas', 'financeiro', 'link', 'pendentes', 'lista_alunos', 'planos', 'dar_baixa', 'alterar_parcela', 'criar_parcela', 'congelar']), contato: z.string().optional(), identificador: z.string().optional(), plano_id: z.coerce.number().optional(), justificativa: z.string().optional(), abonar: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean()).optional(), valor: z.string().optional(), vencimento: z.string().optional(), provedor: z.enum(['stripe', 'asaas']).optional(), titulo: z.string().optional(), meses: z.coerce.number().optional(), a_partir_de: z.string().optional(), situacao: z.enum(['overdue', 'due', 'all']).optional(), bruto: z.boolean().optional(), parcela_id: z.number().optional(), forma: z.enum(['pix', 'boleto', 'card']).optional() },
  async executar(a, ctx = {}) {
    if (!sistemaLigado()) return { aviso: 'O Sistema SEMINAD não está conectado.' };
    if (['aluno', 'notas'].includes(a.acao) && modoDe('academico.consultas') === 'desligado') return { aviso: 'Consulta ao sistema desligada pelo Diretor.' };
    if (['financeiro', 'link'].includes(a.acao) && modoDe('tesouraria.links') === 'desligado') return { aviso: 'Links de pagamento desligados pelo Diretor. Oriente a pagar pela área do aluno.' };
    if (a.acao === 'lista_alunos') {
      if (ctx.ramal) return { erro: 'Esta ação é só do Diretor, pelo conector principal da Central.' };
      const lista = await listarAlunos();
      const alunos = lista
        .filter((x) => x.ativo !== false)
        .map((x) => ({ nome: x.nome, email: x.email || '', telefone: x.telefone || '', ead: !!(x.cursos?.seminad_ead || []).length, presencial: !!(x.cursos?.seminad_pres || []).length, suspenso: !!x.suspenso }));
      return { total: alunos.length, comEmail: alunos.filter((x) => x.email).length, alunos };
    }
    if (a.acao === 'pendentes') {
      const st = a.situacao || 'all';
      if (a.bruto) return await pendentes({ status: st, page: 1, page_size: 100 });
      const lista = await todosPendentes(st);
      return { total: lista.length, parcelas: lista.map((p) => ({ aluno: p.aluno?.nome, alunoId: p.aluno?.id, telefone: p.aluno?.telefone, parcela: p.title, parcelaId: p.id, situacao: p.status, valor: p.amount_display, vencimento: String(p.due_date || '').split('-').reverse().join('/') })) };
    }
    if (['planos', 'dar_baixa', 'alterar_parcela', 'criar_parcela', 'congelar'].includes(a.acao)) {
      if (ctx.ramal && a.acao !== 'planos') return { erro: 'Esta ação é só do Diretor, pelo conector principal da Central.' };
      const al = a.identificador ? await buscarAluno(a.identificador) : a.contato ? await alunoDoWhatsapp(a.contato) : null;
      if (!al) return { naoEncontrado: true, aviso: 'Aluno não encontrado. Informe CPF, e-mail, código do sistema ou o número do WhatsApp.' };
      const base = `alunos/${al.id}/financeiro/`;
      const precisa = (campos) => campos.filter((c) => a[c] === undefined || a[c] === '');
      try {
        if (a.acao === 'planos') return { aluno: al.nome, alunoId: al.id, ...(await api(base + 'planos/', { semCache: true })) };
        if (a.acao === 'dar_baixa') {
          const f = precisa(['parcela_id', 'justificativa']);
          if (f.length) return { erro: `Faltou: ${f.join(', ')}` };
          const r = await api(`${base}parcelas/${a.parcela_id}/dar-baixa/`, { metodo: 'POST', corpo: { note: a.justificativa, forgive: !!a.abonar } });
          registrar('tesouraria', a.abonar ? 'Parcela abonada no Sistema (ordem do Diretor)' : 'Baixa manual no Sistema (ordem do Diretor)', `${r.title} · ${r.amount_display} · ${a.justificativa}`.slice(0, 200), al.nome);
          return { ok: true, aluno: al.nome, parcela: r };
        }
        if (a.acao === 'alterar_parcela') {
          const f = precisa(['parcela_id', 'justificativa']);
          if (f.length) return { erro: `Faltou: ${f.join(', ')}` };
          const corpo = { note: a.justificativa };
          if (a.valor) corpo.valor = a.valor;
          if (a.vencimento) corpo.vencimento = a.vencimento;
          if (a.provedor) corpo.provedor = a.provedor;
          const r = await api(`${base}parcelas/${a.parcela_id}/`, { metodo: 'PATCH', corpo });
          registrar('tesouraria', 'Parcela alterada no Sistema (ordem do Diretor)', `${r.title} · ${r.amount_display} · venc. ${r.due_date} · ${a.justificativa}`.slice(0, 200), al.nome);
          return { ok: true, aluno: al.nome, parcela: r };
        }
        if (a.acao === 'criar_parcela') {
          const f = precisa(['plano_id', 'valor', 'vencimento', 'justificativa']);
          if (f.length) return { erro: `Faltou: ${f.join(', ')}` };
          const r = await api(`${base}planos/${a.plano_id}/parcelas/`, { metodo: 'POST', corpo: { valor: a.valor, vencimento: a.vencimento, titulo: a.titulo || '', note: a.justificativa } });
          registrar('tesouraria', 'Parcela criada no Sistema (ordem do Diretor)', `${r.title} · ${r.amount_display} · venc. ${r.due_date}`.slice(0, 200), al.nome);
          return { ok: true, aluno: al.nome, parcela: r };
        }
        if (a.acao === 'congelar') {
          const f = precisa(['plano_id', 'meses', 'a_partir_de', 'justificativa']);
          if (f.length) return { erro: `Faltou: ${f.join(', ')}` };
          const r = await api(`${base}planos/${a.plano_id}/congelar/`, { metodo: 'POST', corpo: { meses: a.meses, a_partir_de: a.a_partir_de, note: a.justificativa } });
          registrar('tesouraria', `Congelamento de ${a.meses} mês(es) no Sistema (ordem do Diretor)`, `${r.movidas?.length || 0} parcela(s) a partir de ${a.a_partir_de} · ${a.justificativa}`.slice(0, 200), al.nome);
          return { ok: true, aluno: al.nome, ...r };
        }
      } catch (e) {
        if (e.status === 404) return { erro: 'O Sistema ainda não tem essa função publicada, ou a parcela/plano não existe.', aluno: al.nome, alunoId: al.id, telefone: al.telefone || al.phone || null };
        if (e.status === 403) return { erro: 'O token da Central não tem o escopo para essa ação. Crie um token novo marcando "Dar baixa manual" e "Criar, alterar e congelar parcelas".' };
        return { erro: e.message };
      }
    }
    if (!a.contato && !a.identificador) return { erro: 'Informe o contato.' };
    const al = a.identificador ? await buscarAluno(a.identificador) : await alunoDoWhatsapp(a.contato);
    if (!al) return { naoEncontrado: true, aviso: 'Não há cadastro no sistema com o número deste WhatsApp. Peça que confirme com a secretaria.' };
    if (a.acao === 'aluno') return resumoAluno(al);
    if (a.acao === 'notas') return resumoNotas(await notas(al.id));
    if (a.acao === 'financeiro') return resumoFinanceiro(await financeiro(al.id));
    const f = await financeiro(al.id);
    if (!(f.open_installments || []).some((p) => p.id === Number(a.parcela_id))) return { erro: 'Essa parcela não está em aberto para esta pessoa.' };
    return { ok: true, link: await gerarLink(al.id, a.parcela_id, a.forma || 'pix') };
  },
};
