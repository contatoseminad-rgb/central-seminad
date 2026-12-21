import { z } from 'zod';
import { buscarPessoas, ficha, salvarPessoa, anotar, novaTarefa, listarTarefas, concluirTarefa, registrarPagamento, pessoaDoContato, contagemCRM, TIPOS } from '../crm.js';

export default {
  nome: 'crm_secretario_geral',
  titulo: 'CRM do SEMINAD (secretário geral)',
  descricao:
    'Fichas de todas as pessoas (interessados, alunos, ex-alunos, parceiros, professores) com curso, mensalidade, histórico e tarefas. acao=buscar (texto, tipo, em_atraso), ficha (id ou contato), salvar (cria ou atualiza; para atualizar passe id), anotar (id, nota), tarefa_nova, tarefas, tarefa_concluir, registrar_pagamento (só quando o Diretor mandar), contagem. Dados pessoais são sigilosos: use só para atender a própria pessoa ou o Diretor.',
  parametros: {
    acao: z.enum(['buscar', 'ficha', 'salvar', 'anotar', 'tarefa_nova', 'tarefas', 'tarefa_concluir', 'registrar_pagamento', 'contagem']),
    id: z.string().optional(),
    contato: z.string().optional().describe('jid do WhatsApp, para achar a ficha de quem está conversando'),
    texto: z.string().optional().describe('busca por nome, telefone, e-mail ou curso; ou texto da tarefa'),
    tipo: z.enum(Object.keys(TIPOS)).optional(),
    em_atraso: z.boolean().optional(),
    nome: z.string().optional(),
    telefone: z.string().optional(),
    email: z.string().optional(),
    curso: z.string().optional(),
    modalidade: z.string().optional(),
    situacao: z.string().optional(),
    obs: z.string().optional(),
    tags: z.array(z.string()).optional(),
    mensalidade_valor: z.number().optional(),
    mensalidade_dia: z.number().optional(),
    mensalidade_ativa: z.boolean().optional(),
    nota: z.string().optional(),
    prazo: z.string().optional().describe('aaaa-mm-dd'),
    mes: z.string().optional().describe('aaaa-mm'),
  },
  async executar(a) {
    const idDe = () => a.id || (a.contato && pessoaDoContato(a.contato)?.id);
    switch (a.acao) {
      case 'buscar':
        return buscarPessoas({ texto: a.texto || '', tipo: a.tipo || '', emAtraso: !!a.em_atraso, limite: 40 });
      case 'ficha': {
        const id = idDe();
        return (id && ficha(id)) || { aviso: 'Ficha não encontrada.' };
      }
      case 'salvar': {
        const campos = { id: idDe() || undefined };
        for (const k of ['nome', 'telefone', 'email', 'tipo', 'curso', 'modalidade', 'situacao', 'obs', 'tags', 'nota']) if (a[k] !== undefined) campos[k] = a[k];
        if (a.mensalidade_valor !== undefined || a.mensalidade_dia !== undefined || a.mensalidade_ativa !== undefined) campos.mensalidade = { valor: a.mensalidade_valor, dia: a.mensalidade_dia, ativo: a.mensalidade_ativa };
        return salvarPessoa(campos, 'Claude');
      }
      case 'anotar':
        anotar(idDe(), `Claude: ${a.nota || a.texto}`);
        return ficha(idDe());
      case 'tarefa_nova':
        return novaTarefa({ pessoaId: idDe() || null, texto: a.texto || a.nota, prazo: a.prazo, responsavel: 'Diretor' });
      case 'tarefas':
        return listarTarefas({ abertas: true });
      case 'tarefa_concluir':
        return concluirTarefa(a.id, true);
      case 'registrar_pagamento':
        return registrarPagamento(idDe(), a.mes || null, 'pedido do Diretor pelo Claude');
      case 'contagem':
        return contagemCRM();
    }
  },
};
