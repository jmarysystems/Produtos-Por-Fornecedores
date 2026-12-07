// Produtos por fornecedor: pesquisa, vínculos e preço tabelado (importação de planilha).
import { sb, listar, criar, excluir } from '../api.js?v=20261207a';
import * as ui from '../ui.js?v=20261207a';

const esc = ui.esc;

export async function render(raiz, ctx) {
  ctx.setTitulo('Produtos por Fornecedor');

  const podeEditar = ctx.pode('cotacao', 'editar') || ctx.pode('produtos', 'editar');

  const [fornecedores, vinculos] = await Promise.all([
    listar('fornecedores', { ordem: 'razao_social' }),
    listar('produto_por_fornecedor', { select: 'id, fornecedor_id, produto_id' }),
  ]);

  const porFornecedor = {};
  for (const v of vinculos) {
    (porFornecedor[v.fornecedor_id] = porFornecedor[v.fornecedor_id] || []).push(v);
  }

  let atual = null;
  let encontrados = [];
  let produtosAtuais = [];
  let tabelaAtual = [];

  raiz.innerHTML = `
    <div class="cartao" style="margin-bottom:16px">
      <div class="cartao-topo">
        <h2>Produtos por Fornecedor</h2>
        <span class="sub" id="contagem">${fornecedores.length} fornecedor(es)</span>
      </div>

      <div class="grade grade-3" style="max-width:1100px">
        <label class="campo"><span>Código do fornecedor (CNPJ/CPF)</span>
          <input type="search" id="busca-codigo" placeholder="Ex.: 59.795.061"></label>
        <label class="campo"><span>Descrição do fornecedor</span>
          <input type="search" id="busca-descricao" placeholder="Ex.: MARIA EVANILDA"></label>
        <label class="campo"><span>Situação do produto</span>
          <select id="situacao">
            <option value="todos" selected>Todos</option>
            <option value="ativo">Ativos</option>
            <option value="inativo">Inativos</option>
          </select></label>
      </div>

      <div id="sugestoes" style="margin-top:10px"></div>
    </div>

    <div class="cartao" style="margin-bottom:16px">
      <div class="cartao-topo">
        <h2 id="titulo-fornecedor">Nenhum fornecedor selecionado</h2>
        <div class="linha-acoes">
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar" hidden>Importar planilha Preço Tabelado</button>' : ''}
          ${podeEditar ? '<button type="button" class="botao-primario" id="adicionar" hidden>Adicionar produto</button>' : ''}
        </div>
      </div>
      <div id="produtos">
        ${ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.')}
      </div>
    </div>

    <div class="cartao" id="cartao-tabela" hidden>
      <div class="cartao-topo">
        <h2>Preço Tabelado <span class="sub" id="tabela-contagem"></span></h2>
        <div class="linha-acoes">
          <button type="button" class="botao-pequeno" id="tabela-importar" hidden>
            Importar planilha</button>
          <button type="button" class="botao-pequeno botao-perigo" id="tabela-limpar" hidden>
            Limpar tabela</button>
        </div>
      </div>
      <div id="tabela-conteudo"></div>
    </div>`;

  const campoCodigo = raiz.querySelector('#busca-codigo');
  const campoDescricao = raiz.querySelector('#busca-descricao');
  const campoSituacao = raiz.querySelector('#situacao');
  const alvoSugestoes = raiz.querySelector('#sugestoes');
  const alvoProdutos = raiz.querySelector('#produtos');
  const tituloFornecedor = raiz.querySelector('#titulo-fornecedor');
  const botaoAdicionar = raiz.querySelector('#adicionar');
  const botaoImportar = raiz.querySelector('#importar');
  const contagem = raiz.querySelector('#contagem');

  const cartaoTabela = raiz.querySelector('#cartao-tabela');
  const conteudoTabela = raiz.querySelector('#tabela-conteudo');
  const contagemTabela = raiz.querySelector('#tabela-contagem');
  const botaoTabelaImportar = raiz.querySelector('#tabela-importar');
  const botaoTabelaLimpar = raiz.querySelector('#tabela-limpar');

  const digitos = (v) => String(v ?? '').replace(/\D/g, '');

  // ------------------------------------------------------------ busca de fornecedor
  function filtrar() {
    const codigo = digitos(campoCodigo.value);
    const descricao = campoDescricao.value.trim().toLowerCase();

    return fornecedores.filter((f) => {
      if (codigo && !digitos(f.cnpj_cpf).includes(codigo)) return false;
      if (descricao) {
        const alvo = `${f.razao_social || ''} ${f.nome_fantasia || ''}`.toLowerCase();
        if (!alvo.includes(descricao)) return false;
      }
      return true;
    });
  }

  function desenharSugestoes() {
    encontrados = filtrar();
    contagem.textContent = encontrados.length === fornecedores.length
      ? `${fornecedores.length} fornecedor(es)`
      : `${encontrados.length} de ${fornecedores.length} fornecedor(es)`;

    if (!encontrados.length) {
      alvoSugestoes.innerHTML = '<p class="sub">Nenhum fornecedor encontrado com esse filtro.</p>';
      selecionar(null);
      return;
    }

    if (encontrados.length === 1) {
      alvoSugestoes.innerHTML = '';
      selecionar(encontrados[0]);
      return;
    }

    if (encontrados.length > 40) {
      alvoSugestoes.innerHTML = `<p class="sub">${encontrados.length} fornecedores
        encontrados — refine a busca para escolher um.</p>`;
      selecionar(null);
      return;
    }

    alvoSugestoes.innerHTML = `
      <div class="tabela-rolagem" style="max-height:230px">
        <table><thead><tr><th>Código</th><th>Fornecedor</th>
          <th>Produtos</th><th></th></tr></thead>
        <tbody>
          ${encontrados.map((f) => `<tr>
            <td class="mono">${esc(f.cnpj_cpf || '—')}</td>
            <td>${esc(f.razao_social || '')}</td>
            <td>${(porFornecedor[f.id] || []).length}</td>
            <td><button type="button" class="botao-pequeno"
                  data-escolher="${esc(f.id)}">Ver produtos</button></td>
          </tr>`).join('')}
        </tbody></table>
      </div>`;

    for (const b of alvoSugestoes.querySelectorAll('[data-escolher]')) {
      b.addEventListener('click', () => {
        selecionar(fornecedores.find((x) => x.id === b.dataset.escolher));
      });
    }
  }

  // ------------------------------------------------------------ seleção
  async function selecionar(fornecedor) {
    atual = fornecedor;
    produtosAtuais = [];
    tabelaAtual = [];

    if (!fornecedor) {
      tituloFornecedor.textContent = 'Nenhum fornecedor selecionado';
      if (botaoAdicionar) botaoAdicionar.hidden = true;
      if (botaoImportar) botaoImportar.hidden = true;
      cartaoTabela.hidden = true;
      alvoProdutos.innerHTML = ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.');
      return;
    }

    tituloFornecedor.textContent = `${fornecedor.cnpj_cpf || ''} ${fornecedor.razao_social || ''}`.trim();
    if (botaoAdicionar) botaoAdicionar.hidden = false;
    if (botaoImportar) botaoImportar.hidden = false;

    alvoProdutos.innerHTML = '<p class="carregando">Carregando produtos…</p>';
    cartaoTabela.hidden = false;
    conteudoTabela.innerHTML = '<p class="carregando">Carregando preço tabelado…</p>';

    const [produtos, tabela] = await Promise.all([
      sb.from('produto_por_fornecedor')
        .select('id, produtos!inner(id, sku, ean, descricao, unidade, ativo, '
          + 'arm_categorias(descricao), arm_marcas(descricao))')
        .eq('fornecedor_id', fornecedor.id)
        .order('id', { ascending: true })
        .limit(500),
      sb.from('preco_tabelado')
        .select('*')
        .eq('fornecedor_id', fornecedor.id)
        .order('descricao_fornecedor', { ascending: true })
        .limit(2000),
    ]);

    produtosAtuais = produtos.error ? [] : (produtos.data || []);
    tabelaAtual = tabela.error ? [] : (tabela.data || []);

    desenharProdutos();
    desenharTabela();

    const podeEditarTabela = podeEditar;
    if (botaoTabelaImportar) botaoTabelaImportar.hidden = !podeEditarTabela;
    if (botaoTabelaLimpar) botaoTabelaLimpar.hidden = !podeEditarTabela || !tabelaAtual.length;
  }

  // ------------------------------------------------------------ produtos do fornecedor
  function desenharProdutos() {
    const situacao = campoSituacao.value;

    const filtrados = produtosAtuais.filter((v) => {
      const p = v.produtos || {};
      if (situacao === 'ativo') return p.ativo !== false;
      if (situacao === 'inativo') return p.ativo === false;
      return true;
    });

    if (!filtrados.length) {
      alvoProdutos.innerHTML = ui.vazio(
        produtosAtuais.length
          ? 'Nenhum produto com essa situação.'
          : 'Nenhum produto ligado a este fornecedor.');
      return;
    }

    alvoProdutos.innerHTML = `
      <div class="sub" style="margin-bottom:8px">${filtrados.length} produto(s) deste fornecedor</div>
      <div class="tabela-rolagem"><table>
        <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
          <th>Categoria</th><th>Marca</th><th>Ativo</th><th></th></tr></thead>
        <tbody>
          ${filtrados.map((v) => {
            const p = v.produtos || {};
            return `<tr>
              <td class="mono">${esc(p.sku || '—')}</td>
              <td class="mono">${esc(p.ean || '—')}</td>
              <td>${esc(p.descricao || '—')}</td>
              <td>${esc(p.unidade || '—')}</td>
              <td>${esc(p.arm_categorias?.descricao || '—')}</td>
              <td>${esc(p.arm_marcas?.descricao || '—')}</td>
              <td>${p.ativo === false
                ? ui.badge('inativo', 'vermelho')
                : ui.badge('ativo', 'verde')}</td>
              <td class="acoes">${podeEditar
                ? `<button type="button" class="botao-pequeno botao-perigo"
                     data-remover="${esc(v.id)}">Remover</button>`
                : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;

    for (const b of alvoProdutos.querySelectorAll('[data-remover]')) {
      b.addEventListener('click', async () => {
        try {
          await excluir('produto_por_fornecedor', b.dataset.remover);
          ui.toast('Vínculo removido.');
          await selecionar(atual);
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }
  }

  // ------------------------------------------------------------ preço tabelado
  function desenharTabela(termo = '') {
    const t = termo.trim().toLowerCase();
    const linhas = t
      ? tabelaAtual.filter((l) => `${l.codigo_claeck || ''} ${l.descricao_claeck || ''} `
        + `${l.codigo_fornecedor || ''} ${l.ean || ''} ${l.descricao_fornecedor || ''}`
        .toLowerCase().includes(t))
      : tabelaAtual;

    contagemTabela.textContent = tabelaAtual.length
      ? `· ${tabelaAtual.length} item(ns) importado(s)`
      : '· nenhum item importado';

    if (botaoTabelaLimpar) botaoTabelaLimpar.hidden = !podeEditar || !tabelaAtual.length;

    if (!tabelaAtual.length) {
      conteudoTabela.innerHTML = ui.vazio(
        'Nenhum preço tabelado importado. Use "Importar planilha".');
      return;
    }

    conteudoTabela.innerHTML = `
      <label class="campo" style="max-width:420px;margin-bottom:10px">
        <span>Filtrar</span>
        <input type="search" id="tabela-filtro" placeholder="SKU, EAN ou descrição"
               value="${esc(termo)}"></label>
      <div class="tabela-rolagem" style="max-height:520px"><table>
        <thead><tr>
          <th>CÓD. CLAECK</th><th>DESCRIÇÃO DO CLAECK</th>
          <th>CÓD. FORNECEDOR</th><th>EAN</th><th>DESCRIÇÃO DO FORNECEDOR</th>
          <th>CUSTO UNIT.</th><th>VENDA TABELA</th><th>QTD EMB.</th>
        </tr></thead>
        <tbody>
          ${linhas.map((l) => `<tr>
            <td class="mono">${esc(l.codigo_claeck || '—')}</td>
            <td>${esc(l.descricao_claeck || '—')}</td>
            <td class="mono">${esc(l.codigo_fornecedor || '—')}</td>
            <td class="mono">${esc(l.ean || '—')}</td>
            <td>${esc(l.descricao_fornecedor || '—')}</td>
            <td class="num">${l.valor_custo == null ? '—' : ui.num(l.valor_custo, 2)}</td>
            <td class="num">${l.valor_venda == null ? '—' : ui.num(l.valor_venda, 2)}</td>
            <td class="num">${l.quantidade_embalagem == null ? '—' : ui.num(l.quantidade_embalagem, 0)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>`;

    const campo = conteudoTabela.querySelector('#tabela-filtro');
    campo?.addEventListener('input', () => {
      const valor = campo.value;
      const posicao = campo.selectionStart;
      desenharTabela(valor);
      const novo = conteudoTabela.querySelector('#tabela-filtro');
      if (novo) { novo.focus(); novo.setSelectionRange(posicao, posicao); }
    });
  }

  botaoTabelaLimpar?.addEventListener('click', async () => {
    if (!atual || !tabelaAtual.length) return;
    if (!window.confirm(`Apagar ${tabelaAtual.length} item(ns) do preço tabelado?`)) return;
    try {
      const { error } = await sb.from('preco_tabelado')
        .delete().eq('fornecedor_id', atual.id);
      if (error) throw new Error(error.message);
      tabelaAtual = [];
      desenharTabela();
      ui.toast('Preço tabelado removido.');
    } catch (erro) { ui.toast(erro.message, 'erro'); }
  });

  // ------------------------------------------------------------ importar planilha
  async function importarPlanilha() {
    if (!atual) return;

    const { fechar, corpo } = ui.modal({
      titulo: 'Importar planilha — Preço Tabelado',
      largura: '760px',
      corpo: `
        <p class="sub" style="margin-top:0">
          Aceita <strong>.xlsx</strong>, <strong>.xls</strong> ou <strong>.csv</strong>.
          Colunas esperadas: CÓDIGO INTERNO DO CLAECK, DESCRIÇÃO DO CLAECK,
          CÓDIGO INTERNO DO FORNECEDOR, EAN, DESCRIÇÃO DO FORNECEDOR,
          VALOR CUSTO UNITÁRIO, VALOR VENDA UNITÁRIO TABELA, QUANTIDADE POR EMBALAGEM.
        </p>
        <label class="campo"><span>Arquivo</span>
          <input type="file" id="arquivo" accept=".xlsx,.xls,.csv"></label>
        <div id="previa" style="margin-top:10px"></div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Importar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    const campoArquivo = corpo.querySelector('#arquivo');
    const previa = corpo.querySelector('#previa');
    const botaoOk = corpo.querySelector('#ok');
    let linhas = [];

    const mapaColunas = {
      'CÓDIGO INTERNO DO CLAECK': 'codigo_claeck',
      'DESCRIÇÃO DO CLAECK': 'descricao_claeck',
      'CÓDIGO INTERNO DO FORNECEDOR': 'codigo_fornecedor',
      EAN: 'ean',
      'DESCRIÇÃO DO FORNECEDOR': 'descricao_fornecedor',
      'VALOR CUSTO UNITÁRIO': 'valor_custo',
      'VALOR VENDA UNITÁRIO TABELA': 'valor_venda',
      'QUANTIDADE POR EMBALAGEM': 'quantidade_embalagem',
    };

    const normalizar = (v) => String(v ?? '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ').trim().toUpperCase();

    function converter(v, tipo) {
      if (v === null || v === undefined || v === '') return null;
      if (tipo === 'texto') {
        const t = String(v).trim();
        return t || null;
      }
      if (typeof v === 'number') return v;
      const t = String(v).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    }

    async function lerArquivo(arquivo) {
      const nome = arquivo.name.toLowerCase();

      if (nome.endsWith('.csv')) {
        const texto = await arquivo.text();
        const separador = texto.split('\n')[0].includes(';') ? ';' : ',';
        const partes = texto.split(/\r?\n/).filter((l) => l.trim());
        const cabecalho = partes[0].split(separador).map((c) => c.replace(/^"|"$/g, ''));
        return partes.slice(1).map((linha) => {
          const colunas = linha.split(separador).map((c) => c.replace(/^"|"$/g, ''));
          const obj = {};
          cabecalho.forEach((c, i) => { obj[c] = colunas[i]; });
          return obj;
        });
      }

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.mjs');
      const buffer = await arquivo.arrayBuffer();
      const livro = XLSX.read(buffer, { type: 'array' });
      const primeira = livro.Sheets[livro.SheetNames[0]];
      return XLSX.utils.sheet_to_json(primeira, { defval: '', raw: true });
    }

    campoArquivo.addEventListener('change', async () => {
      const arquivo = campoArquivo.files && campoArquivo.files[0];
      if (!arquivo) return;

      previa.innerHTML = '<p class="sub">Lendo arquivo…</p>';
      botaoOk.disabled = true;

      try {
        const brutos = await lerArquivo(arquivo);
        if (!brutos.length) throw new Error('A planilha está vazia.');

        const chaves = Object.keys(brutos[0]);
        const dePara = {};
        for (const [esperado, campo] of Object.entries(mapaColunas)) {
          const achado = chaves.find((c) => normalizar(c) === normalizar(esperado));
          if (achado) dePara[campo] = achado;
        }

        if (!Object.keys(dePara).length) {
          throw new Error('Não encontrei as colunas esperadas na primeira linha.');
        }

        linhas = brutos.map((linha) => ({
          fornecedor_id: atual.id,
          codigo_claeck: converter(linha[dePara.codigo_claeck], 'texto'),
          descricao_claeck: converter(linha[dePara.descricao_claeck], 'texto'),
          codigo_fornecedor: converter(linha[dePara.codigo_fornecedor], 'texto'),
          ean: converter(linha[dePara.ean], 'texto'),
          descricao_fornecedor: converter(linha[dePara.descricao_fornecedor], 'texto'),
          valor_custo: converter(linha[dePara.valor_custo], 'numero'),
          valor_venda: converter(linha[dePara.valor_venda], 'numero'),
          quantidade_embalagem: converter(linha[dePara.quantidade_embalagem], 'numero'),
        })).filter((l) => l.codigo_fornecedor || l.ean || l.descricao_fornecedor);

        previa.innerHTML = `
          <p class="sub"><strong>${linhas.length}</strong> linha(s) reconhecida(s).
             Colunas lidas: ${Object.keys(dePara).join(', ')}.</p>
          <div class="tabela-rolagem" style="max-height:220px"><table>
            <thead><tr><th>CÓD. CLAECK</th><th>DESCRIÇÃO</th><th>CÓD. FORNEC.</th>
              <th>EAN</th><th>CUSTO</th><th>VENDA</th><th>QTD</th></tr></thead>
            <tbody>${linhas.slice(0, 8).map((l) => `<tr>
              <td class="mono">${esc(l.codigo_claeck || '—')}</td>
              <td>${esc((l.descricao_fornecedor || '').slice(0, 48))}</td>
              <td class="mono">${esc(l.codigo_fornecedor || '—')}</td>
              <td class="mono">${esc(l.ean || '—')}</td>
              <td class="num">${l.valor_custo ?? '—'}</td>
              <td class="num">${l.valor_venda ?? '—'}</td>
              <td class="num">${l.quantidade_embalagem ?? '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>`;

        botaoOk.disabled = !linhas.length;
      } catch (erro) {
        previa.innerHTML = `<p class="sub" style="color:#b3261e">${esc(erro.message)}</p>`;
      }
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      botaoOk.disabled = true;
      botaoOk.textContent = 'Importando…';
      try {
        // resolve produto_id pelo SKU ou EAN
        const skus = [...new Set(linhas.map((l) => l.codigo_claeck).filter(Boolean))];
        const eans = [...new Set(linhas.map((l) => l.ean).filter(Boolean))];
        const mapaSku = {};
        const mapaEan = {};

        for (let i = 0; i < skus.length; i += 200) {
          // eslint-disable-next-line no-await-in-loop
          const { data } = await sb.from('produtos')
            .select('id, sku').in('sku', skus.slice(i, i + 200));
          for (const p of data || []) mapaSku[p.sku] = p.id;
        }
        for (let i = 0; i < eans.length; i += 200) {
          // eslint-disable-next-line no-await-in-loop
          const { data } = await sb.from('produtos')
            .select('id, ean').in('ean', eans.slice(i, i + 200));
          for (const p of data || []) mapaEan[p.ean] = p.id;
        }

        const registros = linhas.map((l) => ({
          ...l,
          produto_id: mapaSku[l.codigo_claeck] || mapaEan[l.ean] || null,
        }));

        const { error: erroLimpeza } = await sb.from('preco_tabelado')
          .delete().eq('fornecedor_id', atual.id);
        if (erroLimpeza) throw new Error(erroLimpeza.message);

        for (let i = 0; i < registros.length; i += 300) {
          // eslint-disable-next-line no-await-in-loop
          const { error } = await sb.from('preco_tabelado')
            .insert(registros.slice(i, i + 300));
          if (error) throw new Error(error.message);
        }

        fechar();
        ui.toast(`${registros.length} item(ns) importado(s).`);
        await selecionar(atual);
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
        botaoOk.textContent = 'Importar';
      }
    });
  }

  botaoImportar?.addEventListener('click', importarPlanilha);
  botaoTabelaImportar?.addEventListener('click', importarPlanilha);

  // ------------------------------------------------------------ adicionar produto
  botaoAdicionar?.addEventListener('click', () => {
    if (!atual) return;

    const ligados = new Set((porFornecedor[atual.id] || []).map((v) => v.produto_id));
    let escolhido = null;

    const { fechar, corpo } = ui.modal({
      titulo: 'Adicionar produto ao fornecedor',
      largura: '700px',
      corpo: `
        <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
          <input type="search" id="busca" autofocus placeholder="digite para procurar"></label>
        <div id="resultados" style="max-height:320px;overflow:auto;margin-top:8px"></div>
        <div class="sub" id="selecionado" style="margin-top:8px"></div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Adicionar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    const busca = corpo.querySelector('#busca');
    const resultados = corpo.querySelector('#resultados');
    const selecionado = corpo.querySelector('#selecionado');
    const botaoOk = corpo.querySelector('#ok');

    let temporizador = null;

    async function procurar(termo) {
      const t = termo.trim();
      if (t.length < 2) {
        resultados.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
        return;
      }

      resultados.innerHTML = '<p class="sub">Procurando…</p>';

      try {
        const { data, error } = await sb.from('produtos')
          .select('id, sku, ean, descricao, unidade')
          .or(`sku.ilike.%${t}%,ean.ilike.%${t}%,descricao.ilike.%${t}%`)
          .order('sku', { ascending: true })
          .limit(30);

        if (error) throw new Error(error.message);

        const livres = (data || []).filter((p) => !ligados.has(p.id));

        if (!livres.length) {
          resultados.innerHTML = '<p class="sub">Nenhum produto encontrado (ou já ligado a este fornecedor).</p>';
          return;
        }

        resultados.innerHTML = `<div class="tabela-rolagem"><table>
          <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th></th></tr></thead>
          <tbody>
            ${livres.map((p) => `<tr>
              <td class="mono">${esc(p.sku || '')}</td>
              <td class="mono">${esc(p.ean || '—')}</td>
              <td>${esc(p.descricao || '')}</td>
              <td><button type="button" class="botao-pequeno"
                    data-escolher="${esc(p.id)}">Selecionar</button></td>
            </tr>`).join('')}
          </tbody>
        </table></div>`;

        for (const b of resultados.querySelectorAll('[data-escolher]')) {
          b.addEventListener('click', () => {
            escolhido = livres.find((p) => p.id === b.dataset.escolher);
            selecionado.innerHTML = escolhido
              ? `<strong>Selecionado:</strong> ${esc(escolhido.sku)} — ${esc(escolhido.descricao)}`
              : '';
            botaoOk.disabled = !escolhido;
          });
        }
      } catch (erro) {
        resultados.innerHTML = `<p class="sub">${esc(erro.message)}</p>`;
      }
    }

    busca.addEventListener('input', () => {
      botaoOk.disabled = true;
      selecionado.innerHTML = '';
      escolhido = null;
      clearTimeout(temporizador);
      temporizador = setTimeout(() => procurar(busca.value), 350);
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (!escolhido) return ui.toast('Escolha um produto.', 'erro');
      botaoOk.disabled = true;
      try {
        await criar('produto_por_fornecedor', {
          fornecedor_id: atual.id, produto_id: escolhido.id,
        });
        (porFornecedor[atual.id] = porFornecedor[atual.id] || []).push({
          id: 'novo', fornecedor_id: atual.id, produto_id: escolhido.id,
        });
        fechar();
        ui.toast('Produto ligado ao fornecedor.');
        await selecionar(atual);
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  });

  for (const campo of [campoCodigo, campoDescricao]) {
    campo.addEventListener('input', desenharSugestoes);
  }
  campoSituacao.addEventListener('change', desenharProdutos);

  desenharSugestoes();
}
