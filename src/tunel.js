// Endereço público (https) para o Claude, o celular e a agenda alcançarem a Central rodando no PC.
// 1) Se o ngrok estiver configurado em Conexões (token + endereço fixo), usa ele: o endereço nunca muda.
// 2) Senão, usa o Cloudflare provisório (o endereço muda a cada reinício).
import { spawn, execSync } from 'node:child_process';
import { valorConexao } from './conexoes.js';

let endereco = null;
let fixo = false;
let atual = null;
let porta = 3000;
let parandoDePropósito = false;
let situacao = { tipo: 'nenhum', estado: 'desligado', erro: null };

export function situacaoTunel() {
  return { ...situacao, endereco };
}

// Fecha um ngrok que tenha ficado aberto de uma vez anterior (evita o erro ERR_NGROK_334)
function fecharNgrokAntigo() {
  try {
    if (process.platform === 'win32') execSync('taskkill /F /IM ngrok.exe', { stdio: 'ignore', windowsHide: true });
    else execSync('pkill -f "ngrok http"', { stdio: 'ignore' });
  } catch {
    /* nenhum aberto */
  }
}

export function enderecoTunel() {
  return endereco;
}
export function tunelFixo() {
  return fixo;
}

function configNgrok() {
  const token = valorConexao('ngrok', 'token');
  let dominio = valorConexao('ngrok', 'dominio').replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
  return token && dominio ? { token, dominio } : null;
}

export function abrirTunel(p) {
  porta = p || porta;
  const ng = configNgrok();
  if (process.env.TUNEL === 'ngrok-sdk') return abrirNgrokNuvem(ng);
  if (ng) return abrirNgrok(ng);
  return abrirCloudflare();
}

function abrirNgrok({ token, dominio }) {
  const exe = process.env.NGROK || 'ngrok';
  if (!atual) fecharNgrokAntigo();
  situacao = { tipo: 'ngrok', estado: 'abrindo', erro: null };
  const proc = spawn(exe, ['http', String(porta), `--url=https://${dominio}`, `--authtoken=${token}`, '--log=stdout'], { windowsHide: true });
  endereco = `https://${dominio}`;
  fixo = true;
  console.log(`[tunel] endereço fixo (ngrok): ${endereco}`);
  const ler = (d) => {
    const t = String(d);
    if (/started tunnel|url=https/i.test(t)) situacao = { tipo: 'ngrok', estado: 'no ar', erro: null };
    if (/ERR_NGROK|error|failed/i.test(t) && !/lvl=info/.test(t)) {
      console.error('[tunel] ngrok:', t.trim().slice(0, 300));
      const cod = (t.match(/ERR_NGROK_\d+/) || [])[0];
      const explica = { ERR_NGROK_334: 'O endereço já estava aberto por outro ngrok. Feche a Central e abra de novo.', ERR_NGROK_105: 'O Authtoken está errado. Cole de novo em Conexões, só o código.', ERR_NGROK_4018: 'O Authtoken está errado. Cole de novo em Conexões, só o código.' };
      situacao = { tipo: 'ngrok', estado: 'com erro', erro: explica[cod] || (cod ? `ngrok: ${cod}` : t.trim().slice(0, 160)) };
    }
  };
  proc.stdout.on('data', ler);
  proc.stderr.on('data', ler);
  proc.on('error', () => {
    situacao = { tipo: 'ngrok', estado: 'com erro', erro: 'O ngrok não está instalado neste PC. Rode o iniciar-no-windows.bat de novo.' };
    console.error('[tunel] ngrok não encontrado. Instale pela Microsoft Store (ngrok) ou: winget install ngrok -s msstore');
  });
  vigiar(proc);
}

// Na nuvem (Railway): o ngrok roda por dentro do próprio programa, com o MESMO endereço fixo do PC.
// Assim o conector do Claude e o app do celular continuam funcionando sem reconectar nada.
let sessaoNuvem = null;
async function abrirNgrokNuvem(ng) {
  if (!ng) {
    situacao = { tipo: 'ngrok', estado: 'desligado', erro: null };
    return;
  }
  situacao = { tipo: 'ngrok', estado: 'abrindo', erro: null };
  try {
    const ngrok = (await import('@ngrok/ngrok')).default;
    try {
      await sessaoNuvem?.close();
    } catch {}
    sessaoNuvem = await ngrok.forward({ addr: porta, authtoken: ng.token, domain: ng.dominio });
    endereco = sessaoNuvem.url();
    fixo = true;
    situacao = { tipo: 'ngrok', estado: 'no ar', erro: null };
    console.log(`[tunel] endereço fixo (ngrok na nuvem): ${endereco}`);
  } catch (e) {
    const t = String(e?.message || e);
    endereco = null;
    situacao = { tipo: 'ngrok', estado: 'com erro', erro: /334|already online/i.test(t) ? 'O endereço fixo ainda está aberto no PC. Feche a Central no PC; tento de novo em 1 minuto.' : `ngrok: ${t.slice(0, 160)}` };
    console.error('[tunel]', t);
    setTimeout(() => abrirTunel(), 60000);
  }
}

function abrirCloudflare() {
  const exe = process.env.CLOUDFLARED || 'cloudflared';
  const proc = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${porta}`], { windowsHide: true });
  endereco = null;
  fixo = false;
  situacao = { tipo: 'cloudflare', estado: 'abrindo', erro: null };
  const ler = (dados) => {
    const m = String(dados).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !endereco) {
      endereco = m[0];
      situacao = { tipo: 'cloudflare', estado: 'no ar', erro: null };
      console.log(`[tunel] endereço provisório: ${endereco}`);
    }
  };
  proc.stdout.on('data', ler);
  proc.stderr.on('data', ler);
  proc.on('error', () => console.error('[tunel] cloudflared não encontrado. Instale com: winget install Cloudflare.cloudflared'));
  vigiar(proc);
}

function vigiar(proc) {
  atual = proc;
  proc.on('exit', (codigo) => {
    if (atual !== proc) return;
    endereco = null;
    if (parandoDePropósito) return;
    if (situacao.estado !== 'com erro') situacao = { ...situacao, estado: 'reabrindo' };
    console.error(`[tunel] encerrado (código ${codigo}). Reabrindo em 10 segundos...`);
    setTimeout(() => abrirTunel(), 10000);
  });
}

// Chamado quando o Diretor salva ou remove o ngrok em Conexões
export function reiniciarTunel() {
  if (process.env.TUNEL === 'ngrok-sdk') return void abrirTunel();
  parandoDePropósito = true;
  const velho = atual;
  atual = null;
  try {
    velho?.kill();
  } catch {
    /* ignora */
  }
  parandoDePropósito = false;
  setTimeout(() => abrirTunel(), 1500);
}

process.on('exit', () => atual?.kill());
process.on('SIGINT', () => process.exit(0));
