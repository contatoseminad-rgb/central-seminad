import { z } from 'zod';
import { criarComunicado, confirmarComunicado, cancelarComunicado, listarComunicados, gruposDisponiveis, PUBLICOS } from '../comunicados.js';
import { situacaoFila } from '../envios.js';
import { modoDe } from '../funcoes.js';

export default {
  nome: 'comunicados',
  titulo: 'Comunicados em massa e grupos',
  descricao: `Comunicados do SEMINAD. acao=grupos lista os grupos do WhatsApp; acao=criar prepara um comunicado e devolve a prévia SEM enviar (texto, publico, filtro do nome do grupo, numeros, documento = id/título de PDF ou imagem da biblioteca; {nome} vira o primeiro nome do aluno); acao=confirmar envia (fila segura, só no horário de envio) e SÓ pode ser usada depois que o Diretor disser que pode mandar; acao=cancelar; acao=listar; acao=fila mostra quanto falta enviar. Públicos: ${Object.entries(PUBLICOS).map(([k, v]) => `${k} (${v})`).join('; ')}.`,
  parametros: {
    acao: z.enum(['grupos', 'criar', 'confirmar', 'cancelar', 'listar', 'fila']),
    texto: z.string().optional(),
    publico: z.enum(['grupos', 'participantes', 'presencial', 'inadimplentes', 'ead', 'todos', 'numeros']).optional(),
    filtro: z.string().optional(),
    numeros: z.string().optional(),
    documento: z.string().optional(),
    id: z.string().optional(),
  },
  async executar(a) {
    if (a.acao === 'grupos') return gruposDisponiveis();
    if (a.acao === 'listar') return listarComunicados();
    if (a.acao === 'fila') return situacaoFila();
    if (a.acao === 'cancelar') return cancelarComunicado(a.id);
    if (modoDe('secretaria.comunicados') === 'desligado') return { aviso: 'Comunicados desligados no painel (Funções › Comunicados em massa).' };
    if (a.acao === 'criar') return criarComunicado(a);
    return confirmarComunicado(a.id);
  },
};
