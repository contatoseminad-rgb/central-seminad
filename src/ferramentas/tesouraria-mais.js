import { z } from 'zod';
import { previaCobranca, configCobranca } from '../cobranca.js';
import { resumoMes, listarLancamentos, lancar, CATEGORIAS } from '../contabil.js';
import { agoraSP } from '../horarios.js';

export default {
  nome: 'tesouraria_e_contabilidade',
  titulo: 'Tesouraria e contabilidade',
  descricao:
    'acao=cobranca_previa mostra quem recebe lembrete de mensalidade hoje e o texto; acao=resumo_mes dá entradas, saídas e saldo por categoria (mes aaaa-mm); acao=lancamentos lista o mês; acao=lancar registra entrada (valor positivo) ou saída (negativo), só quando o Diretor pedir. Mensalidades são pagas sempre pelo sistema do SEMINAD; nunca diga que um pagamento foi confirmado.',
  parametros: {
    acao: z.enum(['cobranca_previa', 'resumo_mes', 'lancamentos', 'lancar']),
    mes: z.string().optional(),
    data: z.string().optional(),
    descricao: z.string().optional(),
    valor: z.number().optional(),
    categoria: z.enum(CATEGORIAS).optional(),
  },
  async executar(a) {
    const mes = a.mes || agoraSP().data.slice(0, 7);
    if (a.acao === 'cobranca_previa') return { regra: configCobranca(), hoje: await previaCobranca() };
    if (a.acao === 'resumo_mes') return resumoMes(mes);
    if (a.acao === 'lancamentos') return listarLancamentos({ mes }).slice(0, 200);
    return lancar({ data: a.data || agoraSP().data, descricao: a.descricao, valor: a.valor, categoria: a.categoria, origem: 'Claude' });
  },
};
