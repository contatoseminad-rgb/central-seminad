import { z } from 'zod';
import { configRamais, listarCasos, statsDeHoje, concluirCasoPeloDiretor, opcoesRamais, CENARIOS } from '../ramais.js';
import { statusSentinela } from '../sentinela.js';
import { ajustes } from '../funcoes.js';

export default {
  nome: 'ramais_da_central',
  titulo: 'Ramais da Central (PABX)',
  descricao:
    'v5.0. acao=ver mostra os ramais (ligado, modo, modelo), os casos abertos de cada pessoa, os números de hoje por ramal e a saúde do WhatsApp (quedas, mensagens que não abriram, recuperadas). acao=concluir_caso fecha o caso de um contato (só quando o Diretor pedir). acao=simular roda as conversas de teste com envio desligado e devolve o resultado (usa créditos do Claude; só quando o Diretor pedir).',
  parametros: {
    acao: z.enum(['ver', 'concluir_caso', 'simular']).default('ver'),
    contato: z.string().optional(),
    cenarios: z.array(z.string()).optional().describe('Ids dos cenários a simular (vazio = todos)'),
  },
  async executar({ acao = 'ver', contato, cenarios }) {
    if (acao === 'concluir_caso') {
      if (!contato) throw new Error('Informe o contato.');
      return concluirCasoPeloDiretor(contato);
    }
    if (acao === 'simular') {
      const { simularCenario } = await import('../atendente.js');
      const lista = CENARIOS.filter((c) => !cenarios?.length || cenarios.includes(c.id));
      const resultados = [];
      for (const c of lista) {
        try {
          resultados.push(await simularCenario(c));
        } catch (e) {
          resultados.push({ id: c.id, titulo: c.titulo, passou: false, erros: [e.message] });
        }
      }
      return { passaram: resultados.filter((r) => r.passou).length, total: resultados.length, resultados };
    }
    const casos = listarCasos();
    return {
      ligado: ajustes().cerebro === 'ramais',
      opcoes: opcoesRamais(),
      ramais: configRamais().map((r) => ({ id: r.id, nome: r.nome, ativo: r.ativo, modo: r.modo, modelo: r.modelo || ajustes().modelo, ferramentas: r.ferramentas, manualEditado: r.manualEditado })),
      hoje: statsDeHoje(),
      casosAbertos: casos.abertos.slice(0, 40).map((c) => ({ contato: c.contato, nome: c.nome, ramal: c.ramal, proximoPasso: c.proximoPasso, bilhete: c.bilhete, atualizado: c.atualizado })),
      whatsapp: statusSentinela(),
    };
  },
};
