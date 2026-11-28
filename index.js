const express = require('express');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const fs = require('fs');
const path = require('path');
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use('/temp', express.static('/tmp'));

// ==================== FILA DE PROCESSAMENTO SEQUENCIAL ====================
const queue = [];
let isProcessingQueue = false;

async function processQueue() {
  if (isProcessingQueue || queue.length === 0) return;
  isProcessingQueue = true;

  const item = queue.shift();
  try {
    await processarCardEInstagramEmSegundoPlano(item.body, item.protocol, item.host);
  } catch (err) {
    console.error("❌ Erro ao processar item da fila:", err);
  }

  isProcessingQueue = false;
  setTimeout(processQueue, 3000);
}
// ============================================================================

function decodificarEntidadesHTML(texto) {
  if (!texto) return "";
  const mapaEntidades = {
    '&aacute;': 'á', '&Aacute;': 'Á',
    '&agrave;': 'à', '&Agrave;': 'À',
    '&acirc;': 'â', '&Acirc;': 'Â',
    '&atilde;': 'ã', '&Atilde;': 'Ã',
    '&eacute;': 'é', '&Eacute;': 'É',
    '&ecirc;': 'ê', '&Ecirc;': 'Ê',
    '&iacute;': 'í', '&Iacute;': 'Í',
    '&oacute;': 'ó', '&Oacute;': 'Ó',
    '&ocirc;': 'ô', '&Ocirc;': 'Ô',
    '&otilde;': 'õ', '&Otilde;': 'Õ',
    '&uacute;': 'ú', '&Uacute;': 'Ú',
    '&uuml;': 'ü', '&Uuml;': 'Ü',
    '&ccedil;': 'ç', '&Ccedil;': 'Ç',
    '&ndash;': '-', '&mdash;': '—',
    '&quot;': '"', '&apos;': "'",
    '&amp;': '&', '&nbsp;': ' ',
    '&laquo;': '«', '&raquo;': '»',
    '&ordm;': 'º', '&ordf;': 'ª'
  };

  return texto
    .replace(/&[a-zA-Z]+;/g, match => mapaEntidades[match] || match)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function escaparHTML(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function limparTextoLixo(str) {
  if (!str) return "";
  let limpo = str
    .replace(/<!\[CDATA\[/gi, '')
    .replace(/\]\]>/gi, '')
    .replace(/<span[^>]*>\s*([A-ZÀ-Ú])\s*<\/span>\s*([a-zà-ú])/gi, '$1$2')
    .replace(/<[^>]*>?/gm, ' ');

  limpo = decodificarEntidadesHTML(limpo);

  limpo = limpo
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^([A-ZÀ-Ú])\s+([a-zà-ú])/g, '$1$2')
    .replace(/^Página Inicial\s+(?:Saúde|Política|Esportes|Cidades|Goiás|Economia|Brasil|Mundo|Segurança|Cultura|Geral|Notícias)?\s*/i, '')
    .replace(/Ir Para o Conteúdo[\s\S]*?(?:Whatsapp|Twitter|Facebook|Compartilhe)/gi, '')
    .replace(/Ir Para o Conteúdo[\s\S]*?Colunas e Blogs/gi, '')
    .replace(/\b(Aparecida de Goiânia|Eleições APURAÇÃO \d+|Apuração ao Vivo|Candidatos por Goiás\d*|Apuração 2º turno\d*|Votação por ci[a-z]*|Veja o resultado|Confira a apuração)\b/gi, '')
    .replace(/\b(Assine|Entre|Adicione ao Google|Fontes Confiáveis|Siga O Antagonista nas redes|Foto:\s*[^.]+)\b/gi, '')
    .replace(/\s*[-|–—]\s*(G1|Jornal Opção|Diário de Goiás|Badiinho|Zap Catalão|Portal Catalão|Blog da Verdade|Diante do Fato|SD News|TV Sudeste|Metrópoles|Poder360|O Antagonista).*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return limpo;
}

function gerarHashtagsDinamicas(titulo, texto) {
  const base = `${titulo} ${texto}`.toLowerCase();
  const tags = [];

  const regras = [
    { regex: /\bcatal[ãa]o\b/, tag: '#Catalao' },
    { regex: /\bouvidor\b/, tag: '#Ouvidor' },
    { regex: /\bgoiandira\b/, tag: '#Goiandira' },
    { regex: /\bipameri\b/, tag: '#Ipameri' },
    { regex: /\bgoi[âa]nia\b/, tag: '#Goiania' },
    { regex: /\b[áa]guas lindas\b/, tag: '#AguasLindas' },
    { regex: /\bentorno\b|\bdistrito federal\b|\bceil[âa]ndia\b/, tag: '#EntornoDF' },
    { regex: /\bgoi[áa]s\b|\bdaniel vilela\b|\bcaiado\b/, tag: '#Goias' },
    { regex: /\bdiabetes\b|\bglicose\b|\bsa[úu]de\b|\bhospital\b|\bsus\b/, tag: '#Saude' },
    { regex: /\bviol[êe]ncia contra a mulher\b|\bmulher\b|\bfeminic[íi]dio\b/, tag: '#ProtecaoAMulher' },
    { regex: /\bhomic[íi]dio\b|\bseguran[çc]a\b|\bpol[íi]cia\b|\bpm\b|\bcrime\b|\bpreso\b/, tag: '#SegurancaPublica' },
    { regex: /\bvila nova\b|\bgoi[áa]s esporte\b|\batl[ée]tico\b|\bcrac\b|\bfutebol\b|\besporte/, tag: '#Esporte' },
    { regex: /\beduca[çc][ãa]o\b|\bescola\b|\buniversidade\b|\bufcat\b/, tag: '#Educacao' },
    { regex: /\beconomia\b|\bemprego\b|\bagroneg[óo]cio\b/, tag: '#Economia' },
    { regex: /\bpol[íi]tica\b|\bc[âa]mara\b|\bprefeitura\b|\bgoverno\b/, tag: '#Politica' }
  ];

  for (const r of regras) {
    if (r.regex.test(base) && !tags.includes(r.tag)) {
      tags.push(r.tag);
      if (tags.length === 2) break;
    }
  }

  if (tags.length < 2) {
    const stopwords = new Set(['para', 'com', 'sem', 'sobre', 'entre', 'após', 'apos', 'pelo', 'pela', 'nos', 'nas', 'dos', 'das', 'que', 'uma', 'como', 'mais', 'terá', 'tera', 'será', 'sera', 'diz', 'afirma', 'anuncia', 'confira', 'veja', 'novo', 'nova']);
    const palavras = titulo
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z\s]/g, ' ')
      .split(/\s+/)
      .filter(p => p.length >= 5 && !stopwords.has(p.toLowerCase()));

    for (const p of palavras) {
      const tagFormatada = '#' + p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
      if (!tags.includes(tagFormatada) && tagFormatada !== '#Centralgoiano' && tagFormatada !== '#Noticias') {
        tags.push(tagFormatada);
        if (tags.length === 2) break;
      }
    }
  }

  while (tags.length < 2) {
    tags.push(tags.includes('#Atualidades') ? '#Informacao' : '#Atualidades');
  }

  return `#CentralGoiano #Noticias ${tags[0]} ${tags[1]}`;
}

function formatarSubtituloInteligente(texto, limiteMax = 130) {
  if (!texto) return "Acompanhe os detalhes e os desdobramentos desta notícia";
  let textoLimpo = limparTextoLixo(texto);
  if (textoLimpo.length <= limiteMax) return textoLimpo;
  let subCortado = textoLimpo.substring(0, limiteMax);
  let ultimoEspaco = subCortado.lastIndexOf(' ');
  if (ultimoEspaco > 40) {
    subCortado = subCortado.substring(0, ultimoEspaco);
  }
  return subCortado.trim() + "...";
}

function extrairApenasLegenda(textoBruto) {
  if (!textoBruto) return "";
  const match = textoBruto.match(/<legenda>([\s\S]*?)<\/legenda>/i);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return textoBruto.replace(/<\/?legenda>/gi, '').trim();
}

function gerarFallbackEquilibrado(tituloLimpo, textoBaseMateria) {
  let textoSemTitulo = textoBaseMateria;
  if (textoSemTitulo.toLowerCase().startsWith(tituloLimpo.toLowerCase())) {
    textoSemTitulo = textoSemTitulo.slice(tituloLimpo.length).trim();
  }

  let sentencas = textoSemTitulo.match(/[^.!?]+[.!?]+["”']?/g) || [textoSemTitulo];
  let paragrafos = [];
  let atual = "";

  for (let s of sentencas) {
    let frase = s.trim();
    if (frase.length < 25) continue;
    if ((atual + " " + frase).length <= 320) {
      atual = (atual + " " + frase).trim();
    } else {
      if (atual) paragrafos.push(atual);
      atual = frase;
    }
    if (paragrafos.length >= 4) break;
  }
  if (atual && paragrafos.length < 4) paragrafos.push(atual);

  let corpo = paragrafos.length > 0 ? paragrafos.join("\n\n") : tituloLimpo;
  const hashtags = gerarHashtagsDinamicas(tituloLimpo, textoBaseMateria);

  return `${corpo}\n\nPara mais informações, acesse: www.centralgoiano.com.br\n\nTem uma informação ou vídeo exclusivo? Envie para o Central Goiano pelo WhatsApp (64) 9 8179-1016.\n\n${hashtags}`;
}

function salvarPaginaPreview(timestamp, protocol, host, tituloLimpo, publicImageUrl, legendaFinal, statusInstagram) {
  const previewFileName = `preview-${timestamp}.html`;
  const previewFilePath = path.join('/tmp', previewFileName);
  const previewUrl = `${protocol}://${host}/temp/${previewFileName}`;

  const corStatus = statusInstagram.startsWith("PUBLICADO") ? "#16a34a" : "#dc2626";
  const dataHora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  const htmlPreview = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Preview CGN - ${escaparHTML(tituloLimpo)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0d0d0d; color: #f5f5f5; font-family: 'Poppins', sans-serif; display: flex; justify-content: center; padding: 24px 16px; }
    .container { width: 100%; max-width: 920px; background: #161616; border: 1px solid #2a2a2a; border-radius: 16px; overflow: hidden; box-shadow: 0 12px 32px rgba(0,0,0,0.6); }
    .topbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 20px; background: #1e1e1e; border-bottom: 1px solid #2a2a2a; }
    .badge { padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; background: ${corStatus}; color: #fff; }
    .meta { font-size: 12px; color: #a3a3a3; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; }
    @media (max-width: 780px) { .grid { grid-template-columns: 1fr; } }
    .col-img { background: #000; display: flex; align-items: center; justify-content: center; border-right: 1px solid #2a2a2a; }
    .col-img img { width: 100%; height: auto; display: block; }
    .col-text { padding: 20px; display: flex; flex-direction: column; justify-content: space-between; gap: 16px; }
    .header-ig { display: flex; align-items: center; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid #2a2a2a; }
    .avatar { width: 34px; height: 34px; border-radius: 50%; background: #e30613; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; }
    .caption { white-space: pre-wrap; font-size: 14px; line-height: 1.55; color: #e5e5e5; max-height: 460px; overflow-y: auto; }
    .actions { display: flex; gap: 10px; padding-top: 12px; border-top: 1px solid #2a2a2a; }
    button, a.btn { flex: 1; padding: 10px 14px; border-radius: 10px; border: none; font-family: inherit; font-weight: 600; font-size: 13px; cursor: pointer; text-align: center; text-decoration: none; }
    .btn-copy { background: #e30613; color: #fff; }
    .btn-list { background: #262626; color: #fff; }
  </style>
</head>
<body>
  <div class="container">
    <div class="topbar">
      <div><strong>centralgoiano</strong> <span class="meta">• ${dataHora}</span></div>
      <span class="badge">${escaparHTML(statusInstagram)}</span>
    </div>
    <div class="grid">
      <div class="col-img">
        <img src="${escaparHTML(publicImageUrl)}" alt="Card gerado" />
      </div>
      <div class="col-text">
        <div>
          <div class="header-ig">
            <div class="avatar">CGN</div>
            <div><strong>centralgoiano</strong><div class="meta">${legendaFinal.length} caracteres</div></div>
          </div>
          <div id="legendaTexto" class="caption" style="margin-top: 14px;">${escaparHTML(legendaFinal)}</div>
        </div>
        <div class="actions">
          <button class="btn-copy" onclick="navigator.clipboard.writeText(document.getElementById('legendaTexto').innerText); this.innerText='Legenda copiada!'">Copiar Legenda</button>
          <a class="btn btn-list" href="${protocol}://${host}/previews">Ver Todos Previews</a>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

  fs.writeFileSync(previewFilePath, htmlPreview, 'utf8');

  // Salva também um registro JSON leve para a página índice /previews
  const indexLogPath = path.join('/tmp', 'previews-index.json');
  let lista = [];
  try {
    if (fs.existsSync(indexLogPath)) {
      lista = JSON.parse(fs.readFileSync(indexLogPath, 'utf8'));
    }
  } catch (e) {}

  lista.unshift({
    titulo: tituloLimpo,
    previewUrl,
    imageUrl: publicImageUrl,
    status: statusInstagram,
    dataHora
  });
  lista = lista.slice(0, 20);
  fs.writeFileSync(indexLogPath, JSON.stringify(lista, null, 2), 'utf8');

  return previewUrl;
}

async function gerarLegendaGeminiOficial(tituloLimpo, textoCompletoMateria, apiKeyGemini) {
  if (!apiKeyGemini) {
    console.error("⚠️ ERRO: GEMINI_API_KEY não configurada no Render!");
    return "";
  }

  const modelos = [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-4-hydrogen'
  ];

  let textoSemTituloDuplicado = textoCompletoMateria;
  if (textoSemTituloDuplicado.toLowerCase().startsWith(tituloLimpo.toLowerCase())) {
    textoSemTituloDuplicado = textoSemTituloDuplicado.slice(tituloLimpo.length).trim();
  }

  const prompt = `Reescreva a notícia abaixo como uma legenda completa e equilibrada para o Instagram do portal Central Goiano, com base estrita nos fatos da matéria, sem inventar informações e ignorando qualquer lixo de menu de site.

DIRETRIZES DE ESTILO E ESTRUTURA:
1. Tom estritamente jornalístico, formal, sóbrio e informativo.
2. NÃO utilize emojis.
3. NÃO repita o título isolado na primeira linha; comece direto no primeiro parágrafo contextualizando a notícia.
4. Escreva entre 4 e 5 parágrafos bem desenvolvidos e equilibrados (entre 900 e 1.400 caracteres no total do texto principal), com início, meio e conclusão completos — NUNCA corte o texto no meio e NUNCA use reticências ("...").
5. Substitua [Hashtag1] e [Hashtag2] por duas hashtags reais e específicas sobre o tema/local da matéria (ex: #Saude #Diabetes ou #Goias #SegurancaPublica).

ESTRUTURA OBRIGATÓRIA DO RODAPÉ (coloque exatamente este bloco ao final):
Para mais informações, acesse: www.centralgoiano.com.br

Tem uma informação ou vídeo exclusivo? Envie para o Central Goiano pelo WhatsApp (64) 9 8179-1016.

#CentralGoiano #Noticias [Hashtag1] [Hashtag2]

REGRA OBRIGATÓRIA DE SAÍDA:
Coloque o texto final da legenda ESTRITAMENTE dentro das tags <legenda> e </legenda>. Não escreva nada fora delas.

Título da Matéria: ${tituloLimpo}
Conteúdo da Matéria: ${textoSemTituloDuplicado.substring(0, 4500)}`;

  for (const modelo of modelos) {
    try {
      const URL_API = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${apiKeyGemini}`;

      const genConfig = {
        temperature: 0.2,
        maxOutputTokens: 8192
      };
      if (!/lite/i.test(modelo)) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const response = await fetch(URL_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: {
            parts: [{
              text: "Você é o editor-chefe do portal Central Goiano. Redija legendas jornalísticas completas, equilibradas, divididas em 4 a 5 parágrafos claros, sem emojis e sem reticências. Sua única saída deve estar entre <legenda> e </legenda>."
            }]
          },
          contents: [{
            parts: [{ text: prompt }]
          }],
          generationConfig: genConfig
        })
      });

      const data = await response.json();

      if (!response.ok) {
        console.error(`⚠️ Falha no modelo ${modelo} (Status ${response.status}):`, JSON.stringify(data.error || data));
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }

      const candidate = data.candidates && data.candidates[0];
      if (candidate && candidate.content && candidate.content.parts) {
        const finishReason = candidate.finishReason || "STOP";
        let textoBruto = candidate.content.parts.map(p => p.text || "").join("");
        let resultado = extrairApenasLegenda(textoBruto);

        const temRodapeCompleto = resultado.includes("www.centralgoiano.com.br") && resultado.includes("#CentralGoiano");

        if (finishReason === "MAX_TOKENS" || !temRodapeCompleto) {
          console.warn(`⚠️ Modelo ${modelo} cortou a resposta (finishReason: ${finishReason}, chars: ${resultado.length}). Tentando próximo modelo...`);
          continue;
        }

        if (resultado && resultado.length > 250) {
          console.log(`✅ Legenda gerada com sucesso via Gemini (${modelo})! Tamanho: ${resultado.length} chars`);
          return resultado;
        }
      }
    } catch (err) {
      console.error(`❌ Erro de rede ao chamar ${modelo}:`, err.message);
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  return "";
}

async function processarCardEInstagramEmSegundoPlano(reqBody, protocol, host) {
  const { titulo, subtitulo, imagemUrl, textoMateria } = reqBody;

  const tituloLimpo = limparTextoLixo(titulo).replace(/^["“'«]|["”'»]$/g, '');
  const imagemFinalCard = imagemUrl;
  let subtituloBruto = subtitulo || textoMateria || "";
  let subtituloLimpo = formatarSubtituloInteligente(subtituloBruto, 130);
  let textoBaseMateria = limparTextoLixo(textoMateria || subtitulo || tituloLimpo);

  const API_KEY_GEMINI = process.env.GEMINI_API_KEY;
  const IG_ACCESS_TOKEN = process.env.INSTAGRAM_ACCESS_TOKEN;
  const IG_USER_ID = process.env.INSTAGRAM_ACCOUNT_ID;

  let browser = null;
  try {
    console.log(`🚀 [Fila] Iniciando processamento para: "${tituloLimpo}"`);
    const executablePath = await chromium.executablePath();
    browser = await puppeteer.launch({
      args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      defaultViewport: { width: 1080, height: 1350, deviceScaleFactor: 2 },
      executablePath: executablePath,
      headless: chromium.headless,
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1080, height: 1350, deviceScaleFactor: 2 });

    const htmlContent = `
    <!DOCTYPE html>
    <html lang="pt-BR">
    <head>
      <meta charset="UTF-8">
      <link href="https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,700;0,800;0,900;1,700;1,800;1,900&display=swap" rel="stylesheet">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { width: 1080px; height: 1350px; background-color: #1a1a1a; font-family: 'Montserrat', Arial, sans-serif; overflow: hidden; position: relative; -webkit-font-smoothing: antialiased; }
        #cgn-card { position: relative; width: 1080px; height: 1350px; background-color: #1a1a1a; overflow: hidden; }
        .cgn-final-bg-wrapper { position: absolute; top: 0; left: 0; width: 1080px; height: 1350px; overflow: hidden; z-index: 1; background-color: #111111; }
        .cgn-final-bg-wrapper img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .cgn-final-gradient-overlay { position: absolute; top: 0; left: 0; width: 1080px; height: 1350px; background: radial-gradient(circle at 12% 12%, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0) 40%), linear-gradient(180deg, rgba(0,0,0,0.1) 0%, rgba(0,0,0,0) 15%, rgba(0,0,0,0) 65%, rgba(0,0,0,0.8) 83%, rgba(0,0,0,0.95) 100%); z-index: 2; }
        .cgn-final-logo-wrapper { position: absolute; top: 55px; left: 75px; z-index: 10; }
        .cgn-final-logo-img { width: 230px; height: auto; display: block; filter: drop-shadow(0px 3px 6px rgba(0, 0, 0, 0.4)); }
        .cgn-final-content-box { position: absolute; bottom: 0; left: 0; width: 1080px; padding: 0 75px 40px 75px; z-index: 5; display: flex; flex-direction: column; }
        .cgn-final-title { font-size: 42px; font-weight: 900; color: #ffffff; line-height: 1.18; margin: 0 0 16px 0; letter-spacing: -0.2px; text-shadow: 0px 2px 8px rgba(0, 0, 0, 0.8); text-align: left; }
        .cgn-final-subtitle { font-size: 26px; font-style: italic; font-weight: 800; color: #ffffff; line-height: 1.25; margin: 0 0 24px 0; letter-spacing: -0.2px; text-shadow: 0px 2px 8px rgba(0, 0, 0, 0.8); text-align: left; }
        .cgn-final-subtitle-link { color: #e30613; font-style: italic; font-weight: 800; }
        .cgn-final-social-row { display: flex; align-items: center; width: 100%; margin-bottom: 18px; }
        .cgn-final-line { flex: 1; height: 2.5px; background-color: #e30613; }
        .cgn-final-icons-group { display: flex; gap: 12px; padding: 0 16px; }
        .cgn-final-icon-circle { width: 30px; height: 30px; border-radius: 50%; background-color: #ffffff; display: flex; align-items: center; justify-content: center; }
        .cgn-final-icon-circle svg { fill: #000000; width: 16px; height: 16px; }
        .cgn-final-domain { text-align: center; width: 100%; font-size: 27px; font-weight: 800; color: #ffffff; letter-spacing: 0.3px; }
      </style>
    </head>
    <body>
      <div id="cgn-card">
        <div class="cgn-final-bg-wrapper"><img id="bg-image" src="${imagemFinalCard}" crossorigin="anonymous" /></div>
        <div class="cgn-final-gradient-overlay"></div>
        <div class="cgn-final-logo-wrapper"><img class="cgn-final-logo-img" crossorigin="anonymous" src="https://blogger.googleusercontent.com/img/a/AVvXsEi4E2jKp6G8IUFdI5IlJdn0NQr1A_DlfyUe0r3RrlfS2AGJ73-6WGm65u81BwsXKg7bGVvGrysbpuTd6uiAppXhzWoPgCP89xanRbdSjUtttLCALl4PEzqbTrIxhe8c9tDwquZYMQj-pjK9ew7zRUF5qEaHoAIwgFW8Nn7mbhmuffn9JEbpqDtbqlugZIYy" /></div>
        <div class="cgn-final-content-box">
          <h1 class="cgn-final-title">${tituloLimpo}</h1>
          <div class="cgn-final-subtitle">${subtituloLimpo} <span class="cgn-final-subtitle-link">materia completa em: www.centralgoiano.com.br</span></div>
          <div class="cgn-final-social-row">
            <div class="cgn-final-line"></div>
            <div class="cgn-final-icons-group">
              <div class="cgn-final-icon-circle"><svg viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg></div>
              <div class="cgn-final-icon-circle"><svg viewBox="0 0 24 24"><path d="M19.615 3.184c-3.604-.246-11.631-.245-15.23 0-3.897.266-4.356 2.62-4.385 8.816.029 6.185.484 8.549 4.385 8.816 3.6.245 11.626.246 15.23 0 3.897-.266 4.356-2.62 4.385-8.816-.029-6.185-.484-8.549-4.385-8.816zm-10.615 12.816v-8l8 3.993-8 4.007z"/></svg></div>
              <div class="cgn-final-icon-circle"><svg viewBox="0 0 24 24"><path d="M9 8H6v4h3v12h5V12h3.642L18 8h-4V6.333C14 5.374 14.5 5 15.5 5H18V0h-3.808C10.592 0 9 1.815 9 5.234V8z"/></svg></div>
            </div>
            <div class="cgn-final-line"></div>
          </div>
          <div class="cgn-final-domain">www.centralgoiano.com.br</div>
        </div>
      </div>
    </body>
    </html>
    `;

    await page.setContent(htmlContent, { waitUntil: 'domcontentloaded', timeout: 25000 });

    try {
      await page.waitForFunction(() => {
        const img = document.getElementById('bg-image');
        return img && img.complete && img.naturalWidth !== 0;
      }, { timeout: 8000 });
    } catch (e) {}

    await new Promise(r => setTimeout(r, 1000));
    const imageBuffer = await page.screenshot({ type: 'png' });
    await browser.close();

    const timestamp = Date.now();
    const fileName = `card-${timestamp}.png`;
    const tempFilePath = path.join('/tmp', fileName);
    fs.writeFileSync(tempFilePath, imageBuffer);
    const publicImageUrl = `${protocol}://${host}/temp/${fileName}`;

    console.log("🤖 Gerando legenda com Gemini Oficial...");
    let legendaFinal = await gerarLegendaGeminiOficial(tituloLimpo, textoBaseMateria, API_KEY_GEMINI);

    if (!legendaFinal || legendaFinal.length < 250) {
      console.warn("⚠️ Usando fallback equilibrado porque o Gemini não retornou legenda completa.");
      legendaFinal = gerarFallbackEquilibrado(tituloLimpo, textoBaseMateria);
    }

    let statusInstagram = "NÃO CONFIGURADO";

    if (!IG_ACCESS_TOKEN || !IG_USER_ID) {
      console.error("❌ ERRO: INSTAGRAM_ACCESS_TOKEN ou INSTAGRAM_ACCOUNT_ID não configurados no Render!");
      statusInstagram = "ERRO: Credenciais IG ausentes no Render";
    } else {
      const mediaUrl = `https://graph.facebook.com/v18.0/${IG_USER_ID}/media`;
      const resMedia = await fetch(mediaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_url: publicImageUrl,
          caption: legendaFinal,
          access_token: IG_ACCESS_TOKEN
        })
      });
      const dataMedia = await resMedia.json();

      if (!dataMedia.id) {
        console.error("❌ Erro ao criar contêiner no Instagram:", JSON.stringify(dataMedia));
        statusInstagram = `FALHA CONTAINER: ${dataMedia.error ? dataMedia.error.message : 'Erro desconhecido'}`;
      } else {
        const creationId = dataMedia.id;
        let containerPronto = false;

        for (let tentativa = 1; tentativa <= 5; tentativa++) {
          await new Promise(r => setTimeout(r, 5000));
          const statusRes = await fetch(`https://graph.facebook.com/v18.0/${creationId}?fields=status_code&access_token=${IG_ACCESS_TOKEN}`);
          const statusData = await statusRes.json();
          if (statusData.status_code === 'FINISHED') {
            containerPronto = true;
            break;
          }
          if (statusData.status_code === 'ERROR') {
            console.error("❌ Meta falhou ao processar a imagem:", JSON.stringify(statusData));
            statusInstagram = "FALHA META: Erro ao processar imagem";
            break;
          }
        }

        if (containerPronto || !statusInstagram.startsWith("FALHA")) {
          const publishUrl = `https://graph.facebook.com/v18.0/${IG_USER_ID}/media_publish`;
          const resPublish = await fetch(publishUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ creation_id: creationId, access_token: IG_ACCESS_TOKEN })
          });
          const dataPublish = await resPublish.json();

          if (dataPublish.id) {
            statusInstagram = `PUBLICADO (ID: ${dataPublish.id})`;
            console.log(`🎉 Publicado com Sucesso no Instagram! Post ID: ${dataPublish.id}`);
          } else {
            const msgErro = dataPublish.error ? dataPublish.error.message : JSON.stringify(dataPublish);
            statusInstagram = `RECUSADO PELO IG: ${msgErro}`;
            console.error("❌ Instagram recusou a publicação (media_publish):", JSON.stringify(dataPublish));
          }
        }
      }
    }

    const linkPreview = salvarPaginaPreview(timestamp, protocol, host, tituloLimpo, publicImageUrl, legendaFinal, statusInstagram);
    console.log(`🔗 PREVIEW DISPONÍVEL EM: ${linkPreview}`);

  } catch (err) {
    if (browser) await browser.close();
    console.error("❌ Erro no processamento em segundo plano:", err);
  }
}

// Painel com os últimos 20 previews gerados (sucesso ou falha)
app.get('/previews', (req, res) => {
  const indexLogPath = path.join('/tmp', 'previews-index.json');
  let lista = [];
  try {
    if (fs.existsSync(indexLogPath)) {
      lista = JSON.parse(fs.readFileSync(indexLogPath, 'utf8'));
    }
  } catch (e) {}

  const itensHtml = lista.length === 0
    ? '<p style="color:#a3a3a3;">Nenhum post processado desde o último reinício do servidor.</p>'
    : lista.map(item => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px;background:#1e1e1e;border:1px solid #2a2a2a;border-radius:12px;margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:12px;">
            <img src="${escaparHTML(item.imageUrl)}" style="width:54px;height:68px;object-fit:cover;border-radius:8px;" />
            <div>
              <div style="font-weight:700;font-size:14px;color:#fff;">${escaparHTML(item.titulo)}</div>
              <div style="font-size:12px;color:#a3a3a3;margin-top:4px;">${escaparHTML(item.dataHora)} • <strong style="color:${item.status.startsWith('PUBLICADO') ? '#4ade80' : '#f87171'}">${escaparHTML(item.status)}</strong></div>
            </div>
          </div>
          <a href="${escaparHTML(item.previewUrl)}" target="_blank" style="padding:8px 14px;background:#e30613;color:#fff;border-radius:8px;text-decoration:none;font-size:12px;font-weight:700;white-space:nowrap;">Abrir Preview</a>
        </div>
      `).join('');

  res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Previews - Central Goiano</title>
  <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700&display=swap" rel="stylesheet">
</head>
<body style="background:#0d0d0d;color:#fff;font-family:'Poppins',sans-serif;padding:24px 16px;display:flex;justify-content:center;">
  <div style="width:100%;max-width:860px;">
    <h2 style="margin-bottom:6px;">Central Goiano — Histórico de Previews</h2>
    <p style="color:#a3a3a3;font-size:13px;margin-bottom:20px;">Visualização da arte, legenda e status de envio para o Instagram.</p>
    ${itensHtml}
  </div>
</body>
</html>`);
});

app.post('/gerar-card', (req, res) => {
  const { titulo, imagemUrl } = req.body;

  if (!titulo) {
    return res.status(400).json({ error: 'Título é obrigatório' });
  }

  if (!imagemUrl || typeof imagemUrl !== 'string' || !imagemUrl.startsWith("http")) {
    return res.json({
      sucesso: false,
      mensagem: "Nenhuma imagem válida encontrada."
    });
  }

  res.json({
    sucesso: true,
    mensagem: "Processamento enfileirado com sucesso."
  });

  queue.push({
    body: req.body,
    protocol: req.protocol,
    host: req.get('host')
  });

  processQueue();
});

app.get('/', (req, res) => {
  res.status(200).send("OK");
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});
