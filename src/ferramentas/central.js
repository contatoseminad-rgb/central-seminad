import { z } from 'zod';
import { painelFuncoes, definirModo, pausarTudo } from '../funcoes.js';
import { statusAtendimento } from '../atendente.js';
import { listarAprovacoes, listarDiretor } from '../filas.js';

export default {
  nome: 'central_funcoes',
  titulo: 'Funções da Central',
  descricao:
    'Mostra a situação da Central de Staff do SEMINAD (funções e seus modos, pausa geral, atendimento de hoje, quantos rascunhos e pendências) e permite mudar o modo de uma função (desligado, rascunho ou automatico) ou pausar/retomar tudo. Só mude algo quando o Diretor pedir.',
  parametros: {
    acao: z.enum(['ver', 'definir_modo', 'pausar_tudo', 'retomar']).default('ver'),
    funcao: z.string().optional().describe('Id da função, por exemplo secretaria.responder'),
    modo: z.enum(['desligado', 'rascunho', 'automatico']).optional(),
  },
  async executar({ acao, funcao, modo }) {
    if (acao === 'definir_modo') definirModo(funcao, modo);
    if (acao === 'pausar_tudo') pausarTudo(true);
    if (acao === 'retomar') pausarTudo(false);
    const p = painelFuncoes();
    return {
      pausado: p.pausado,
      funcoes: p.funcoes.map((f) => ({ id: f.id, nome: f.nome, departamento: f.departamento, modo: f.modo, pronta: f.pronta })),
      atendimentoHoje: statusAtendimento(),
      rascunhosParaAprovar: listarAprovacoes().length,
      pendenciasDoDiretor: listarDiretor().length,
    };
  },
};
