// Conector do Claude (MCP). Carrega sozinho tudo o que estiver em src/ferramentas.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ferramentas');

const ferramentas = [];
for (const arquivo of fs.readdirSync(PASTA).filter((a) => a.endsWith('.js')).sort()) {
  const mod = await import(pathToFileURL(path.join(PASTA, arquivo)).href);
  ferramentas.push(mod.default);
}

function criarServidor(permitidas = null) {
  const servidor = new McpServer({ name: 'central-seminad', version: '5.0.0' });
  for (const f of ferramentas) {
    if (permitidas && !permitidas.includes(f.nome)) continue;
    servidor.registerTool(
      f.nome,
      { title: f.titulo, description: f.descricao, inputSchema: f.parametros },
      async (args) => {
        try {
          const resultado = await f.executar(args || {}, { ramal: !!permitidas });
          if (resultado && resultado.__conteudo) return { content: resultado.__conteudo };
          return { content: [{ type: 'text', text: JSON.stringify(resultado, null, 2) }] };
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: e.message }] };
        }
      }
    );
  }
  return servidor;
}

export function rotasMcp(app, token) {
  const caminho = `/mcp/${token}`;
  app.post(caminho, async (req, res) => {
    const servidor = criarServidor();
    const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transporte.close();
      servidor.close();
    });
    try {
      await servidor.connect(transporte);
      await transporte.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp]', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Erro interno' }, id: null });
    }
  });
  const naoPermitido = (_req, res) =>
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Método não permitido' }, id: null });
  app.get(caminho, naoPermitido);
  app.delete(caminho, naoPermitido);

  // v5.0: um link de conector para cada ramal, só com as ferramentas daquele departamento
  app.post('/mcp-ramal/:token', async (req, res) => {
    const { ramalPorToken } = await import('./ramais.js');
    const r = ramalPorToken(String(req.params.token || ''));
    if (!r) return res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Ramal não encontrado' }, id: null });
    const servidor = criarServidor(r.mcp);
    const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transporte.close();
      servidor.close();
    });
    try {
      await servidor.connect(transporte);
      await transporte.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp ramal]', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Erro interno' }, id: null });
    }
  });
  app.get('/mcp-ramal/:token', naoPermitido);
  app.delete('/mcp-ramal/:token', naoPermitido);
  return { caminho, total: ferramentas.length };
}
