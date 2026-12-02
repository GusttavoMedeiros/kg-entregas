// Atualização do app instalado em rede fraca.
// Um arquivo grande usado só no PDF não pode cancelar a atualização inteira;
// um arquivo essencial continua obrigatório para não misturar versões.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ORIGEM = 'https://kg-entregas.vercel.app';
const fonte = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');

function carregarSw({ rede, cachesAntigos = {}, tempoOpcional } = {}) {
  const armazem = new Map(); // nome do cache -> Map(url -> Response)
  for (const [nome, itens] of Object.entries(cachesAntigos)) {
    armazem.set(nome, new Map(Object.entries(itens).map(([url, corpo]) => [url, new Response(corpo)])));
  }
  const abrir = nome => {
    if (!armazem.has(nome)) armazem.set(nome, new Map());
    const itens = armazem.get(nome);
    return {
      match: async req => itens.get(typeof req === 'string' ? req : req.url)?.clone(),
      put: async (req, res) => { itens.set(typeof req === 'string' ? req : req.url, res.clone()); },
      addAll: async lista => {
        const respostas = [];
        for (const caminho of lista) {
          const url = new URL(caminho, ORIGEM + '/sw.js').href;
          const res = await rede(url, {});
          if (!res.ok) throw new TypeError('addAll: resposta ' + res.status + ' em ' + url);
          respostas.push([url, res]);
        }
        for (const [url, res] of respostas) itens.set(url, res);
      },
    };
  };
  const handlers = {};
  const ctx = {
    self: {
      location: { origin: ORIGEM, href: ORIGEM + '/sw.js' },
      addEventListener: (nome, fn) => { handlers[nome] = fn; },
      skipWaiting: () => {},
      clients: { claim: () => {} },
    },
    caches: {
      open: async nome => abrir(nome),
      keys: async () => [...armazem.keys()],
      delete: async nome => armazem.delete(nome),
      match: async req => {
        for (const itens of armazem.values()) {
          const achado = itens.get(req.url);
          if (achado) return achado.clone();
        }
        return undefined;
      },
    },
    fetch: (req, opcoes = {}) => rede(typeof req === 'string' ? req : req.url, opcoes),
    Request, Response, URL, AbortController, setTimeout, clearTimeout, atob, console,
  };
  let codigo = fonte;
  if (tempoOpcional) codigo = codigo.replace(/TEMPO_MAXIMO_OPCIONAL = \d+/, `TEMPO_MAXIMO_OPCIONAL = ${tempoOpcional}`);
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);

  async function instalar() {
    let espera;
    handlers.install({ waitUntil: p => { espera = p; } });
    await espera;
  }
  const cacheAtual = () => armazem.get(`${vm.runInContext('CACHE_VERSION', ctx)}-assets`) || new Map();
  const lista = nome => vm.runInContext(`[...${nome}]`, ctx);
  return { instalar, cacheAtual, lista };
}

const abs = caminho => new URL(caminho, ORIGEM + '/sw.js').href;
const WORKER = abs('./vendor/pdf.worker.min.js');

test('pdf.worker falhando na rede não cancela a atualização e reaproveita a cópia anterior', async () => {
  const sw = carregarSw({
    rede: async url => {
      if (url === WORKER) throw new TypeError('Failed to fetch');
      return new Response('novo:' + url);
    },
    cachesAntigos: { 'kg-v88-assets': { [WORKER]: 'worker-da-versao-anterior' } },
  });
  await sw.instalar();
  const cache = sw.cacheAtual();
  for (const caminho of sw.lista('ASSETS_ESSENCIAIS')) {
    assert.ok(cache.has(abs(caminho)), 'essencial ausente: ' + caminho);
  }
  assert.equal(await cache.get(WORKER).text(), 'worker-da-versao-anterior');
  assert.equal(await cache.get(abs('./vendor/pdf.min.js')).text(), 'novo:' + abs('./vendor/pdf.min.js'));
});

test('arquivo opcional que não responde é abandonado no tempo limite', async () => {
  const sw = carregarSw({
    tempoOpcional: 30,
    rede: (url, opcoes) => {
      if (url === WORKER) {
        return new Promise((_, rejeitar) => {
          opcoes.signal?.addEventListener('abort', () => rejeitar(new Error('AbortError')));
        });
      }
      return Promise.resolve(new Response('novo'));
    },
  });
  const inicio = Date.now();
  await sw.instalar();
  assert.ok(Date.now() - inicio < 2000, 'a instalação ficou presa esperando o arquivo opcional');
  assert.equal(sw.cacheAtual().has(WORKER), false, 'sem cópia anterior, o worker é baixado quando o PDF for usado');
});

test('resposta de erro num opcional também não cancela a atualização', async () => {
  const sw = carregarSw({
    rede: async url => (url === WORKER ? new Response('', { status: 503 }) : new Response('novo')),
    cachesAntigos: { 'kg-v88-assets': { [WORKER]: 'worker-da-versao-anterior' } },
  });
  await sw.instalar();
  assert.equal(await sw.cacheAtual().get(WORKER).text(), 'worker-da-versao-anterior');
});

test('arquivo essencial falhando mantém a versão anterior inteira', async () => {
  const sw = carregarSw({
    rede: async url => {
      if (url.includes('/app.js?v=')) throw new TypeError('Failed to fetch');
      return new Response('novo');
    },
  });
  await assert.rejects(sw.instalar());
});

test('nenhum arquivo do app ficou de fora das duas listas', () => {
  const sw = carregarSw({ rede: async () => new Response('') });
  const essenciais = sw.lista('ASSETS_ESSENCIAIS');
  const opcionais = sw.lista('ASSETS_OPCIONAIS');
  const todos = [...essenciais, ...opcionais];
  assert.equal(new Set(todos).size, todos.length, 'arquivo repetido nas listas');
  for (const caminho of todos) {
    if (caminho === './') continue;
    const arquivo = caminho.replace(/^\.\//, '').replace(/\?.*$/, '');
    assert.ok(fs.existsSync(path.join(__dirname, arquivo)), 'arquivo não existe: ' + caminho);
  }
  for (const caminho of ['./', './index.html', './manifest.json']) {
    assert.ok(essenciais.includes(caminho), caminho + ' precisa ser essencial');
  }
  // Todo script e estilo versionado do index.html precisa ser essencial.
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const versionados = [...html.matchAll(/(?:src|href)="([^"]+\?v=\d+)"/g)].map(m => './' + m[1]);
  assert.ok(versionados.length >= 5, 'esperava encontrar os arquivos versionados do index.html');
  for (const caminho of new Set(versionados)) {
    assert.ok(essenciais.includes(caminho), caminho + ' precisa ser essencial');
  }
  for (const caminho of opcionais) {
    assert.match(caminho, /^\.\/(vendor\/|app-icon-(maskable-)?512\.png$)/, caminho + ' não deveria ser opcional');
  }
});
