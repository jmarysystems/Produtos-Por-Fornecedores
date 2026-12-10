// Produtos por fornecedor: pesquisa, vínculos e preço tabelado (importação de planilha).
import { sb, listar, listarTudo, criar, atualizar, excluir } from '../api.js?v=20261209a';
import * as ui from '../ui.js?v=20261207a';

const esc = ui.esc;

export async function render(raiz, ctx) {
  ctx.setTitulo('Produtos por Fornecedor');

  const podeEditar = ctx.pode('cotacao', 'editar') || ctx.pode('produtos', 'editar');

  // A tela abre primeiro e carrega os dados depois: antes, ela esperava
  // TODOS os 54 mil vínculos (55 consultas paginadas em sequência) antes de
  // desenhar qualquer coisa, e numa conexão lenta estourava o limite de 60 s
  // da página ("A aplicação não iniciou"). Os vínculos agora são buscados
  // só quando o fornecedor é selecionado ou contado.
  let fornecedores = [];
  let fornecedoresCarregados = false;

  let atual = null;
  let encontrados = [];
  let produtosAtuais = [];
  let tabelaAtual = [];
  let totalVinculos = null;
  const contagemVinculos = new Map();
  let filtroCodigoProduto = '';
  let filtroDescricaoProduto = '';

  raiz.innerHTML = `
    <div class="cartao" style="margin-bottom:16px">
      <div class="cartao-topo">
        <h2>Produtos por Fornecedor</h2>
        <div class="linha-acoes">
          <span class="sub" id="contagem">Carregando fornecedores…</span>
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar-produtos-geral">Importar Planilha Produtos</button>' : ''}
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar-geral">Importar planilha Preço Tabelado</button>' : ''}
        </div>
      </div>

      <div class="grade grade-3" style="max-width:1100px">
        <label class="campo"><span>Código do fornecedor (CNPJ/CPF ou código)</span>
          <input type="search" id="busca-codigo" placeholder="Ex.: 13406 ou 59.795.061" disabled></label>
        <label class="campo"><span>Descrição do fornecedor</span>
          <input type="search" id="busca-descricao" placeholder="Ex.: MARIA EVANILDA" disabled></label>
        <label class="campo"><span>Situação do produto</span>
          <select id="situacao">
            <option value="todos" selected>Todos</option>
            <option value="ativo">Ativos</option>
            <option value="inativo">Inativos</option>
          </select></label>
      </div>

      <div id="sugestoes" style="margin-top:10px">
        <p class="sub">Carregando fornecedores…</p>
      </div>
    </div>

    <div class="cartao" style="margin-bottom:16px">
      <div class="cartao-topo">
        <h2 id="titulo-fornecedor">Nenhum fornecedor selecionado</h2>
        <div class="linha-acoes">
          <button type="button" class="botao-pequeno" id="exportar-produtos" hidden>Exportar Planilha</button>
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar" hidden>Importar Planilha Produtos</button>' : ''}
          ${podeEditar ? '<button type="button" class="botao-primario" id="adicionar" hidden>Adicionar produto</button>' : ''}
        </div>
      </div>
      <div class="abas" id="abas-fornecedor" hidden>
        <button type="button" class="aba ativa" data-aba="produtos">Produtos</button>
        <button type="button" class="aba" data-aba="tabela">Preço Tabelado</button>
      </div>
      <div id="produtos">
        ${ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.')}
      </div>
      <div id="cartao-tabela" hidden>
        <div class="cartao-topo">
          <h2>Preço Tabelado <span class="sub" id="tabela-contagem"></span></h2>
          <div class="linha-acoes">
            <button type="button" class="botao-pequeno" id="tabela-exportar" hidden>
              Exportar Planilha</button>
            <button type="button" class="botao-pequeno" id="tabela-importar" hidden>
              Importar planilha</button>
            <button type="button" class="botao-pequeno botao-perigo" id="tabela-limpar" hidden>
              Excluir Tabela</button>
          </div>
        </div>
        <div id="tabela-conteudo"></div>
      </div>
    </div>`;

  const campoCodigo = raiz.querySelector('#busca-codigo');
  const campoDescricao = raiz.querySelector('#busca-descricao');
  const campoSituacao = raiz.querySelector('#situacao');
  const alvoSugestoes = raiz.querySelector('#sugestoes');
  const alvoProdutos = raiz.querySelector('#produtos');
  const tituloFornecedor = raiz.querySelector('#titulo-fornecedor');
  const botaoAdicionar = raiz.querySelector('#adicionar');
  const botaoImportar = raiz.querySelector('#importar');
  const botaoExportarProdutos = raiz.querySelector('#exportar-produtos');
  const botaoImportarGeral = raiz.querySelector('#importar-geral');
  const botaoImportarProdutosGeral = raiz.querySelector('#importar-produtos-geral');
  const contagem = raiz.querySelector('#contagem');

  const cartaoTabela = raiz.querySelector('#cartao-tabela');
  const conteudoTabela = raiz.querySelector('#tabela-conteudo');
  const contagemTabela = raiz.querySelector('#tabela-contagem');
  const botaoTabelaImportar = raiz.querySelector('#tabela-importar');
  const botaoTabelaLimpar = raiz.querySelector('#tabela-limpar');
  const botaoTabelaExportar = raiz.querySelector('#tabela-exportar');
  const abasFornecedor = raiz.querySelector('#abas-fornecedor');
  const botoesAba = [...raiz.querySelectorAll('#abas-fornecedor .aba')];

  // Quantidade de vínculos por fornecedor, buscada sob demanda e guardada
  // em cache (coluna "Produtos" da lista de sugestões e aba Produtos).
  async function contarVinculos(fornecedorId) {
    if (contagemVinculos.has(fornecedorId)) return contagemVinculos.get(fornecedorId);
    const { count, error } = await sb.from('produto_por_fornecedor')
      .select('*', { count: 'exact', head: true })
      .eq('fornecedor_id', fornecedorId);
    const total = error ? null : (count ?? 0);
    if (total !== null) contagemVinculos.set(fornecedorId, total);
    return total;
  }

  // Carrega só os fornecedores (2 consultas); a tela já está desenhada.
  async function carregarFornecedores() {
    try {
      fornecedores = await listarTudo('fornecedores', { ordem: 'razao_social' });
      fornecedoresCarregados = true;
      campoCodigo.disabled = false;
      campoDescricao.disabled = false;
      contagem.textContent = `${fornecedores.length} fornecedor(es)`;
      desenharSugestoes();
    } catch (erro) {
      alvoSugestoes.innerHTML = `<p class="sub" style="color:#b3261e">`
        + `Não foi possível carregar os fornecedores: ${esc(erro.message)} `
        + `<button type="button" class="botao-pequeno" id="tentar-novamente">Tentar novamente</button></p>`;
      alvoSugestoes.querySelector('#tentar-novamente')
        ?.addEventListener('click', () => {
          alvoSugestoes.innerHTML = '<p class="sub">Carregando fornecedores…</p>';
          carregarFornecedores();
        });
    }
  }

  // ------------------------------------------------------------ abas Produtos / Preço Tabelado
  function atualizarAbas() {
    const abaProdutos = botoesAba.find((b) => b.dataset.aba === 'produtos');
    const abaTabela = botoesAba.find((b) => b.dataset.aba === 'tabela');
    const total = totalVinculos ?? produtosAtuais.length;
    if (abaProdutos) abaProdutos.textContent = total ? `Produtos (${total})` : 'Produtos';
    if (abaTabela) abaTabela.textContent = tabelaAtual.length ? `Preço Tabelado (${tabelaAtual.length})` : 'Preço Tabelado';
  }

  function mostrarAba(nome) {
    for (const b of botoesAba) b.classList.toggle('ativa', b.dataset.aba === nome);
    alvoProdutos.hidden = nome !== 'produtos';
    cartaoTabela.hidden = nome !== 'tabela';
    // Os botões do cabeçalho (exportar/importar/adicionar) pertencem à aba
    // Produtos; a aba Preço Tabelado tem os próprios botões no painel.
    if (botaoAdicionar) botaoAdicionar.hidden = nome !== 'produtos' || !atual;
    if (botaoImportar) botaoImportar.hidden = nome !== 'produtos' || !atual;
    if (botaoExportarProdutos) botaoExportarProdutos.hidden = nome !== 'produtos' || !atual;
  }

  for (const b of botoesAba) {
    b.addEventListener('click', () => mostrarAba(b.dataset.aba));
  }

  const digitos = (v) => String(v ?? '').replace(/\D/g, '');

  // "14 - NORSA REFRIGERANTES S.A": código do fornecedor antes do nome.
  function nomeFornecedor(f) {
    const nome = f.razao_social || f.nome_fantasia || '';
    const codigo = String(f.codigo_fornecedor || '').trim();
    return codigo ? `${codigo} - ${nome}` : nome;
  }

  // Título do cartão: "13406 - P J CORTES BOVINOS E TRANSPORTES EIRELI ME
  // - CNPJ 23.045.646/0001-90". Sem CNPJ cadastrado, igual a nomeFornecedor.
  // Raiz parcial de CNPJ (8 dígitos, ex.: 13907892) sai como 13.907.892.
  function tituloFornecedorTexto(f) {
    const base = nomeFornecedor(f);
    const d = digitos(f.cnpj_cpf);
    if (!d) return base;
    let doc = String(f.cnpj_cpf).trim();
    let rotulo = '';
    if (d.length === 14) {
      doc = d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
      rotulo = 'CNPJ ';
    } else if (d.length === 11) {
      doc = d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
      rotulo = 'CPF ';
    } else if (d.length === 8) {
      doc = d.replace(/^(\d{2})(\d{3})(\d{3})$/, '$1.$2.$3');
    }
    return `${base} - ${rotulo}${doc}`;
  }

  // ------------------------------------------------------------ busca de fornecedor
  function filtrar() {
    const codigo = digitos(campoCodigo.value);
    const descricao = campoDescricao.value.trim().toLowerCase();

    return fornecedores.filter((f) => {
      if (codigo) {
        // código do fornecedor (ex.: 13406) ou CNPJ/CPF
        const cnpj = digitos(f.cnpj_cpf);
        const cod = String(f.codigo_fornecedor || '').trim();
        if (!cnpj.includes(codigo) && !cod.includes(codigo)) return false;
      }
      if (descricao) {
        const alvo = `${f.razao_social || ''} ${f.nome_fantasia || ''}`.toLowerCase();
        if (!alvo.includes(descricao)) return false;
      }
      return true;
    });
  }

  function desenharSugestoes() {
    if (!fornecedoresCarregados) return;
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
            <td>${esc(nomeFornecedor(f))}</td>
            <td class="num" data-contagem="${esc(f.id)}">${contagemVinculos.has(f.id) ? contagemVinculos.get(f.id) : '…'}</td>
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

    // Contagens dos fornecedores visíveis, em paralelo; a célula é
    // preenchida quando a consulta volta (o cache evita repetir).
    for (const f of encontrados) {
      if (!contagemVinculos.has(f.id)) {
        contarVinculos(f.id).then((total) => {
          const celula = alvoSugestoes.querySelector(`[data-contagem="${f.id}"]`);
          if (celula && total !== null) celula.textContent = total;
        }).catch(() => { /* mantém "…" */ });
      }
    }
  }

  // ------------------------------------------------------------ seleção
  async function selecionar(fornecedor) {
    atual = fornecedor;
    produtosAtuais = [];
    tabelaAtual = [];
    totalVinculos = null;
    filtroCodigoProduto = '';
    filtroDescricaoProduto = '';

    if (!fornecedor) {
      tituloFornecedor.textContent = 'Nenhum fornecedor selecionado';
      if (botaoAdicionar) botaoAdicionar.hidden = true;
      if (botaoImportar) botaoImportar.hidden = true;
      if (botaoExportarProdutos) botaoExportarProdutos.hidden = true;
      abasFornecedor.hidden = true;
      cartaoTabela.hidden = true;
      alvoProdutos.hidden = false;
      alvoProdutos.innerHTML = ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.');
      return;
    }

    tituloFornecedor.textContent = tituloFornecedorTexto(fornecedor);
    if (botaoAdicionar) botaoAdicionar.hidden = false;
    if (botaoImportar) botaoImportar.hidden = false;
    if (botaoExportarProdutos) botaoExportarProdutos.hidden = false;
    abasFornecedor.hidden = false;

    alvoProdutos.innerHTML = '<p class="carregando">Carregando produtos…</p>';
    conteudoTabela.innerHTML = '<p class="carregando">Carregando preço tabelado…</p>';

    const [produtos, tabela, total] = await Promise.all([
      sb.from('produto_por_fornecedor')
        .select('id, produtos!inner(id, sku, ean, descricao, unidade, ativo, '
          + 'categoria_id, subcategoria_id, familia_id, marca_id, '
          + 'arm_categorias(descricao), arm_marcas(descricao))')
        .eq('fornecedor_id', fornecedor.id)
        .order('id', { ascending: true })
        .limit(500),
      sb.from('preco_tabelado')
        .select('*')
        .eq('fornecedor_id', fornecedor.id)
        .order('descricao_fornecedor', { ascending: true })
        .limit(2000),
      sb.from('produto_por_fornecedor')
        .select('*', { count: 'exact', head: true })
        .eq('fornecedor_id', fornecedor.id),
    ]);

    produtosAtuais = produtos.error ? [] : (produtos.data || []);
    tabelaAtual = tabela.error ? [] : (tabela.data || []);
    totalVinculos = total.error ? null : (total.count ?? null);
    if (totalVinculos !== null) contagemVinculos.set(fornecedor.id, totalVinculos);

    desenharProdutos();
    desenharTabela();
    atualizarAbas();
    mostrarAba('produtos');

    const podeEditarTabela = podeEditar;
    if (botaoTabelaImportar) botaoTabelaImportar.hidden = !podeEditarTabela;
    if (botaoTabelaLimpar) botaoTabelaLimpar.hidden = !podeEditarTabela || !tabelaAtual.length;
    if (botaoTabelaExportar) botaoTabelaExportar.hidden = !tabelaAtual.length;
  }

  // ------------------------------------------------------------ produtos do fornecedor
  function desenharProdutos() {
    const situacao = campoSituacao.value;
    const buscaCodigo = filtroCodigoProduto.trim().toLowerCase();
    const buscaDescricao = filtroDescricaoProduto.trim().toLowerCase();
    const temFiltroProduto = !!(buscaCodigo || buscaDescricao);

    const filtrados = produtosAtuais.filter((v) => {
      const p = v.produtos || {};
      if (situacao === 'ativo' && p.ativo === false) return false;
      if (situacao === 'inativo' && p.ativo !== false) return false;
      if (buscaCodigo) {
        const alvo = `${p.sku || ''} ${p.ean || ''}`.toLowerCase();
        if (!alvo.includes(buscaCodigo)) return false;
      }
      if (buscaDescricao) {
        if (!(p.descricao || '').toLowerCase().includes(buscaDescricao)) return false;
      }
      return true;
    });

    const contagemTexto = (() => {
      if (temFiltroProduto) return `${filtrados.length} produto(s) com esse filtro`;
      const total = totalVinculos ?? produtosAtuais.length;
      if (situacao === 'todos') {
        return `${total} produto(s) deste fornecedor`
          + (total > produtosAtuais.length ? ` · mostrando ${produtosAtuais.length}` : '');
      }
      return `${filtrados.length} produto(s) com esta situação`;
    })();

    alvoProdutos.innerHTML = `
      <div class="grade grade-2" style="max-width:820px;margin-bottom:10px">
        <label class="campo"><span>Código do produto (SKU ou EAN)</span>
          <input type="search" id="filtro-produto-codigo" placeholder="Ex.: 104233 ou 90186"
                 value="${esc(filtroCodigoProduto)}"></label>
        <label class="campo"><span>Descrição do produto</span>
          <input type="search" id="filtro-produto-descricao" placeholder="Ex.: PATINHO"
                 value="${esc(filtroDescricaoProduto)}"></label>
      </div>
      <div class="sub" style="margin-bottom:8px">${contagemTexto}</div>
      ${!filtrados.length ? ui.vazio(
        produtosAtuais.length
          ? (temFiltroProduto
            ? 'Nenhum produto encontrado com esse filtro.'
            : 'Nenhum produto com essa situação.')
          : 'Nenhum produto ligado a este fornecedor.')
      : `<div class="tabela-rolagem"><table>
        <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
          <th>Categoria</th><th>Marca</th><th>Editar</th><th></th></tr></thead>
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
              <td>${podeEditar
                ? `<button type="button" class="botao-pequeno"
                     data-editar-produto="${esc(p.id)}">Editar</button>`
                : ''}</td>
              <td class="acoes">${podeEditar
                ? `<button type="button" class="botao-pequeno botao-perigo"
                     data-remover="${esc(v.id)}">Remover</button>`
                : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`}`;

    const campoCodigoProduto = alvoProdutos.querySelector('#filtro-produto-codigo');
    campoCodigoProduto?.addEventListener('input', () => {
      const valor = campoCodigoProduto.value;
      const posicao = campoCodigoProduto.selectionStart;
      filtroCodigoProduto = valor;
      desenharProdutos();
      const novo = alvoProdutos.querySelector('#filtro-produto-codigo');
      if (novo) { novo.focus(); novo.setSelectionRange(posicao, posicao); }
    });

    const campoDescricaoProduto = alvoProdutos.querySelector('#filtro-produto-descricao');
    campoDescricaoProduto?.addEventListener('input', () => {
      const valor = campoDescricaoProduto.value;
      const posicao = campoDescricaoProduto.selectionStart;
      filtroDescricaoProduto = valor;
      desenharProdutos();
      const novo = alvoProdutos.querySelector('#filtro-produto-descricao');
      if (novo) { novo.focus(); novo.setSelectionRange(posicao, posicao); }
    });

    for (const b of alvoProdutos.querySelectorAll('[data-remover]')) {
      b.addEventListener('click', async () => {
        try {
          await excluir('produto_por_fornecedor', b.dataset.remover);
          ui.toast('Vínculo removido.');
          await selecionar(atual);
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }

    for (const b of alvoProdutos.querySelectorAll('[data-editar-produto]')) {
      b.addEventListener('click', () => {
        const vinculo = filtrados.find((v) => (v.produtos || {}).id === b.dataset.editarProduto);
        if (vinculo) editarProduto(vinculo.produtos);
      });
    }
  }

  // ------------------------------------------------------------ preço tabelado
  function filtrarTabela(termo) {
    const t = termo.trim().toLowerCase();
    if (!t) return tabelaAtual;
    return tabelaAtual.filter((l) => (
      `${l.codigo_claeck || ''} ${l.descricao_claeck || ''} ${l.codigo_fornecedor || ''} `
      + `${l.ean || ''} ${l.descricao_fornecedor || ''}`
    ).toLowerCase().includes(t));
  }

  function desenharTabela(termo = '') {
    const linhas = filtrarTabela(termo);

    contagemTabela.textContent = tabelaAtual.length
      ? (termo.trim()
        ? `· ${linhas.length} de ${tabelaAtual.length} item(ns) com esse filtro`
        : `· ${tabelaAtual.length} item(ns) importado(s)`)
      : '· nenhum item importado';

    if (botaoTabelaLimpar) botaoTabelaLimpar.hidden = !podeEditar || !tabelaAtual.length;
    if (botaoTabelaExportar) botaoTabelaExportar.hidden = !tabelaAtual.length;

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
      ${linhas.length ? '' : '<p class="sub">Nenhum item encontrado com esse filtro.</p>'}
      <div class="tabela-rolagem" style="max-height:520px"><table>
        <thead><tr>
          <th>CÓD. CLAECK</th><th>DESCRIÇÃO DO CLAECK</th>
          <th>CÓD. FORNECEDOR</th><th>EAN</th><th>DESCRIÇÃO DO FORNECEDOR</th>
          <th>CUSTO UNIT.</th><th>VENDA TABELA</th><th>QTD EMB.</th><th>Editar</th>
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
            <td>${podeEditar
              ? `<button type="button" class="botao-pequeno"
                   data-editar-tabela="${esc(l.id)}">Editar</button>`
              : ''}</td>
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

    for (const b of conteudoTabela.querySelectorAll('[data-editar-tabela]')) {
      b.addEventListener('click', () => {
        const linha = tabelaAtual.find((l) => String(l.id) === b.dataset.editarTabela);
        if (linha) editarTabela(linha);
      });
    }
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

  // ------------------------------------------------------------ exportar planilha
  function nomeArquivoExportacao(tipo) {
    const codigo = String(atual?.codigo_fornecedor || atual?.id || '').trim();
    const nome = String(atual?.razao_social || atual?.nome_fantasia || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const data = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${tipo}-${codigo || 'fornecedor'}${nome ? `-${nome}` : ''}-${data}.xlsx`;
  }

  async function exportarXlsx(nomeArquivo, cabecalho, linhas) {
    const XLSX = await import('../xlsx.full.min.js?v=20261209i');
    const planilha = XLSX.utils.aoa_to_sheet([cabecalho, ...linhas]);
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, planilha, 'Dados');
    XLSX.writeFile(livro, nomeArquivo);
  }

  // Exporta TODOS os vínculos do fornecedor (não só os 500 da tabela),
  // respeitando o filtro de situação da tela.
  async function exportarProdutos() {
    if (!atual) return;
    try {
      const vinculos = await listarTudo('produto_por_fornecedor', {
        select: 'id, produtos!inner(id, sku, ean, descricao, unidade, ativo, '
          + 'arm_categorias(descricao), arm_marcas(descricao))',
        eq: { fornecedor_id: atual.id },
      });
      const situacao = campoSituacao.value;
      // Mesma ordem e mesmos nomes de coluna da importação, para o arquivo
      // exportado poder voltar pela importação: o código do produto no
      // fornecedor e a qtd. por embalagem vêm do Preço Tabelado.
      const porProduto = new Map(
        tabelaAtual.filter((l) => l.produto_id).map((l) => [l.produto_id, l]),
      );
      const codigoFornecedor = atual.codigo_fornecedor || '';
      const nomeFornecedor = atual.razao_social || atual.nome_fantasia || '';
      const linhas = vinculos.filter((v) => {
        const p = v.produtos || {};
        if (situacao === 'ativo') return p.ativo !== false;
        if (situacao === 'inativo') return p.ativo === false;
        return true;
      }).map((v) => {
        const p = v.produtos || {};
        const tab = porProduto.get(p.id);
        return [p.sku || '', p.descricao || '', tab?.codigo_fornecedor || '',
          p.ean || '', codigoFornecedor, nomeFornecedor, p.unidade || '', '',
          tab?.quantidade_embalagem ?? ''];
      });
      if (!linhas.length) return ui.toast('Nenhum produto para exportar.', 'erro');
      await exportarXlsx(nomeArquivoExportacao('produtos'),
        ['CÓDIGO INTERNO DA LOJA', 'DESCRIÇÃO DA LOJA',
          'CÓDIGO INTERNO DO FORNECEDOR', 'EAN', 'CÓDIGO DO FORNECEDOR',
          'DESCRIÇÃO DO FORNECEDOR', 'EMBALAGEM VENDA', 'EMBALAGEM COMPRA',
          'QUANTIDADE POR EMBALAGEM'], linhas);
      ui.toast(`${linhas.length} produto(s) exportado(s).`);
    } catch (erro) { ui.toast(erro.message, 'erro'); }
  }

  // Exporta o preço tabelado exibido (respeita o filtro digitado na tela).
  async function exportarTabela() {
    if (!atual) return;
    try {
      const termo = conteudoTabela.querySelector('#tabela-filtro')?.value || '';
      const linhas = filtrarTabela(termo).map((l) => [
        l.codigo_claeck || '', l.descricao_claeck || '', l.codigo_fornecedor || '',
        l.ean || '', l.descricao_fornecedor || '',
        l.valor_custo ?? '', l.valor_venda ?? '', l.quantidade_embalagem ?? '',
      ]);
      if (!linhas.length) return ui.toast('Nenhum item para exportar.', 'erro');
      await exportarXlsx(nomeArquivoExportacao('preco-tabelado'),
        ['CÓDIGO INTERNO DO CLAECK', 'DESCRIÇÃO DO CLAECK',
          'CÓDIGO INTERNO DO FORNECEDOR', 'EAN', 'DESCRIÇÃO DO FORNECEDOR',
          'VALOR CUSTO UNITÁRIO', 'VALOR VENDA UNITÁRIO TABELA',
          'QUANTIDADE POR EMBALAGEM'], linhas);
      ui.toast(`${linhas.length} item(ns) exportado(s).`);
    } catch (erro) { ui.toast(erro.message, 'erro'); }
  }

  // ------------------------------------------------------------ editar produto
  // Modal com duas abas: "Produto" (cadastro em produtos) e
  // "Produto por Fornecedor" (dados do fornecedor em preco_tabelado).
  async function editarProduto(produto) {
    if (!produto) return;
    let categorias = [];
    let subcategorias = [];
    let familias = [];
    let marcas = [];
    try {
      [categorias, subcategorias, familias, marcas] = await Promise.all([
        listarTudo('arm_categorias', { ordem: 'descricao' }),
        listarTudo('arm_subcategorias', { ordem: 'descricao' }),
        listarTudo('arm_familias', { ordem: 'descricao' }),
        listarTudo('arm_marcas', { ordem: 'descricao' }),
      ]);
    } catch (erro) { ui.toast(erro.message, 'erro'); return; }

    // Dados do produto por fornecedor: linha do Preço Tabelado para este par
    // (fornecedor, produto); se não houver, os campos ficam vazios.
    let tabela = null;
    try {
      const { data } = await sb.from('preco_tabelado')
        .select('*')
        .eq('fornecedor_id', atual.id)
        .eq('produto_id', produto.id)
        .order('id', { ascending: true });
      tabela = (data || [])[0] || null;
    } catch (erro) { /* sem preço tabelado: os campos ficam vazios */ }

    const numero = (v) => {
      if (v === null || v === undefined || String(v).trim() === '') return null;
      const n = Number(String(v).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    };

    const { fechar, corpo } = ui.modal({
      titulo: `Editar produto — ${produto.sku || ''}`,
      largura: '560px',
      corpo: `
        <form id="form-editar-produto">
          <div class="abas" id="abas-editar">
            <button type="button" class="aba ativa" data-aba="produto">Produto</button>
            <button type="button" class="aba" data-aba="fornecedor">Produto por Fornecedor</button>
          </div>
          <div id="aba-produto" style="margin-top:12px">
            ${ui.campoTexto('Descrição', 'descricao', produto.descricao || '', { obrigatorio: true })}
            ${ui.campoTexto('EAN', 'ean', produto.ean || '')}
            ${ui.campoTexto('Unidade', 'unidade', produto.unidade || '')}
            ${ui.campoSelect('Categoria', 'categoria_id',
              categorias.map((c) => ({ valor: c.id, rotulo: c.descricao })),
              produto.categoria_id, { vazio: '— sem categoria —' })}
            ${ui.campoSelect('Subcategoria', 'subcategoria_id',
              subcategorias.map((c) => ({ valor: c.id, rotulo: c.descricao })),
              produto.subcategoria_id, { vazio: '— sem subcategoria —' })}
            ${ui.campoSelect('Família', 'familia_id',
              familias.map((c) => ({ valor: c.id, rotulo: c.descricao })),
              produto.familia_id, { vazio: '— sem família —' })}
            ${ui.campoSelect('Marca', 'marca_id',
              marcas.map((m) => ({ valor: m.id, rotulo: m.descricao })),
              produto.marca_id, { vazio: '— sem marca —' })}
            <label class="campo"><span>Ativo</span>
              <select name="ativo">
                <option value="sim" ${produto.ativo !== false ? 'selected' : ''}>Sim</option>
                <option value="nao" ${produto.ativo === false ? 'selected' : ''}>Não</option>
              </select></label>
          </div>
          <div id="aba-fornecedor" style="margin-top:12px" hidden>
            ${ui.campoTexto('Cód. Claeck', 'tabela_codigo_claeck', tabela?.codigo_claeck || '')}
            ${ui.campoTexto('Descrição do Claeck', 'tabela_descricao_claeck', tabela?.descricao_claeck || '')}
            ${ui.campoTexto('Código Interno do Fornecedor', 'tabela_codigo_fornecedor', tabela?.codigo_fornecedor || '')}
            ${ui.campoTexto('EAN', 'tabela_ean', tabela?.ean || '')}
            ${ui.campoTexto('Descrição do Fornecedor', 'tabela_descricao_fornecedor', tabela?.descricao_fornecedor || '')}
            ${ui.campoTexto('Custo unit.', 'tabela_valor_custo', tabela?.valor_custo ?? '')}
            ${ui.campoTexto('Venda tabela', 'tabela_valor_venda', tabela?.valor_venda ?? '')}
            ${ui.campoTexto('Qtd. embalagem', 'tabela_quantidade_embalagem', tabela?.quantidade_embalagem ?? '')}
          </div>
          <div class="linha-acoes" style="margin-top:12px">
            <button type="submit" class="botao-primario" id="ok">Salvar</button>
            <button type="button" id="cancelar">Cancelar</button>
          </div>
        </form>`,
    });

    const botoesAba = [...corpo.querySelectorAll('#abas-editar .aba')];
    const painelProduto = corpo.querySelector('#aba-produto');
    const painelFornecedor = corpo.querySelector('#aba-fornecedor');
    for (const b of botoesAba) {
      b.addEventListener('click', () => {
        for (const x of botoesAba) x.classList.toggle('ativa', x === b);
        painelProduto.hidden = b.dataset.aba !== 'produto';
        painelFornecedor.hidden = b.dataset.aba !== 'fornecedor';
      });
    }

    const form = corpo.querySelector('#form-editar-produto');
    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = ui.dadosDoForm(form);
      if (!dados.descricao) return ui.toast('Informe a descrição.', 'erro');
      const botaoOk = corpo.querySelector('#ok');
      botaoOk.disabled = true;
      try {
        await atualizar('produtos', produto.id, {
          descricao: dados.descricao,
          ean: dados.ean || null,
          unidade: dados.unidade || 'un',
          categoria_id: dados.categoria_id || null,
          subcategoria_id: dados.subcategoria_id || null,
          familia_id: dados.familia_id || null,
          marca_id: dados.marca_id || null,
          ativo: dados.ativo === 'sim',
        });
        // Aba Produto por Fornecedor (tabela Preço Tabelado).
        const patchTabela = {
          codigo_claeck: dados.tabela_codigo_claeck || null,
          descricao_claeck: dados.tabela_descricao_claeck || null,
          codigo_fornecedor: dados.tabela_codigo_fornecedor || null,
          ean: dados.tabela_ean || null,
          descricao_fornecedor: dados.tabela_descricao_fornecedor || null,
          valor_custo: numero(dados.tabela_valor_custo),
          valor_venda: numero(dados.tabela_valor_venda),
          quantidade_embalagem: numero(dados.tabela_quantidade_embalagem),
        };
        const temDadosTabela = Object.values(patchTabela).some((v) => v !== null);
        if (tabela) {
          await atualizar('preco_tabelado', tabela.id, patchTabela);
        } else if (temDadosTabela) {
          await criar('preco_tabelado', {
            fornecedor_id: atual.id,
            produto_id: produto.id,
            ...patchTabela,
          });
        }
        fechar();
        ui.toast('Produto atualizado.');
        await selecionar(atual);
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------ editar preço tabelado
  function editarTabela(linha) {
    if (!linha) return;

    const numero = (v) => {
      if (v === null || v === undefined || String(v).trim() === '') return null;
      const n = Number(String(v).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    };

    const { fechar, corpo } = ui.modal({
      titulo: 'Editar preço tabelado',
      largura: '560px',
      corpo: `
        <form id="form-editar-tabela">
          ${ui.campoTexto('Cód. Claeck', 'codigo_claeck', linha.codigo_claeck || '')}
          ${ui.campoTexto('Descrição do Claeck', 'descricao_claeck', linha.descricao_claeck || '')}
          ${ui.campoTexto('Cód. Fornecedor', 'codigo_fornecedor', linha.codigo_fornecedor || '')}
          ${ui.campoTexto('EAN', 'ean', linha.ean || '')}
          ${ui.campoTexto('Descrição do Fornecedor', 'descricao_fornecedor', linha.descricao_fornecedor || '')}
          ${ui.campoTexto('Custo unit.', 'valor_custo', linha.valor_custo ?? '')}
          ${ui.campoTexto('Venda tabela', 'valor_venda', linha.valor_venda ?? '')}
          ${ui.campoTexto('Qtd. embalagem', 'quantidade_embalagem', linha.quantidade_embalagem ?? '')}
          <div class="linha-acoes" style="margin-top:12px">
            <button type="submit" class="botao-primario" id="ok">Salvar</button>
            <button type="button" id="cancelar">Cancelar</button>
          </div>
        </form>`,
    });

    const form = corpo.querySelector('#form-editar-tabela');
    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = ui.dadosDoForm(form);
      const botaoOk = corpo.querySelector('#ok');
      botaoOk.disabled = true;
      try {
        const patch = {
          codigo_claeck: dados.codigo_claeck || null,
          descricao_claeck: dados.descricao_claeck || null,
          codigo_fornecedor: dados.codigo_fornecedor || null,
          ean: dados.ean || null,
          descricao_fornecedor: dados.descricao_fornecedor || null,
          valor_custo: numero(dados.valor_custo),
          valor_venda: numero(dados.valor_venda),
          quantidade_embalagem: numero(dados.quantidade_embalagem),
        };
        await atualizar('preco_tabelado', linha.id, patch);
        Object.assign(linha, patch);
        fechar();
        ui.toast('Preço tabelado atualizado.');
        const termo = conteudoTabela.querySelector('#tabela-filtro')?.value || '';
        desenharTabela(termo);
        atualizarAbas();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------ importar planilha
  async function importarPlanilha() {
    if (!fornecedoresCarregados) {
      ui.toast('Aguarde o carregamento dos fornecedores.', 'erro');
      return;
    }
    const { fechar, corpo } = ui.modal({
      titulo: 'Importar planilha — Produtos por Fornecedor',
      largura: '760px',
      corpo: `
        <p class="sub" style="margin-top:0">
          Aceita <strong>.xlsx</strong>, <strong>.xls</strong> ou <strong>.csv</strong>
          (planilha do relatório 160027 — Lista de Itens por Fornecedor,
          uma loja por arquivo).<br>
          Colunas esperadas: CÓDIGO INTERNO DA LOJA, DESCRIÇÃO DA LOJA,
          CÓDIGO INTERNO DO FORNECEDOR, EAN, CÓDIGO DO FORNECEDOR,
          DESCRIÇÃO DO FORNECEDOR, EMBALAGEM VENDA, EMBALAGEM COMPRA,
          QUANTIDADE POR EMBALAGEM.<br>
          O fornecedor é procurado na tabela Fornecedores pela razão social /
          nome fantasia ou pela raiz do CNPJ. Se encontrar, o Código do Fornecedor
          é gravado no cadastro. Se não encontrar, o fornecedor é criado com os
          dados do arquivo e associado. Os produtos são ligados ao fornecedor na
          tabela Produtos por Fornecedor; vínculos já existentes são mantidos.
          A loja do arquivo é mostrada na conferência. A tabela Preço Tabelado
          não é alterada.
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
    const botaoCancelar = corpo.querySelector('#cancelar');
    let linhas = [];
    let grupos = [];

    const mapaColunas = {
      'CÓDIGO INTERNO DA LOJA': 'sku',
      'DESCRIÇÃO DA LOJA': 'loja',
      'CÓDIGO INTERNO DO FORNECEDOR': 'codigo_interno_fornecedor',
      EAN: 'ean',
      'CÓDIGO DO FORNECEDOR': 'codigo_fornecedor',
      'DESCRIÇÃO DO FORNECEDOR': 'descricao_fornecedor',
      'EMBALAGEM VENDA': 'embalagem_venda',
      'EMBALAGEM COMPRA': 'embalagem_compra',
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

    // "13.907.892 TATYANE DIOGENES MOTA" -> { cnpj: '13907892', nome: 'TATYANE DIOGENES MOTA' }
    // "3A DISTRIBUIDORA DE ALIM.LTDA ME" -> { cnpj: '', nome: '3A DISTRIBUIDORA DE ALIM.LTDA ME' }
    // O relatório pode trazer "Telefone: ..." no fim da descrição; é descartado.
    function dividirDescricaoFornecedor(desc) {
      const limpa = String(desc || '').split(/telefone:/i)[0];
      const partes = limpa.trim().split(/\s+/).filter(Boolean);
      if (!partes.length) return { cnpj: '', nome: '' };
      const primeiro = partes[0];
      const soDigitos = primeiro.replace(/\D/g, '');
      if (/^\d{2,3}\.\d{3}\.\d{3}$/.test(primeiro)
        || (soDigitos.length >= 8 && /^\d+$/.test(primeiro))) {
        return { cnpj: soDigitos, nome: partes.slice(1).join(' ') };
      }
      return { cnpj: '', nome: partes.join(' ') };
    }

    // Procura o fornecedor do arquivo na tabela `fornecedores` (já carregada na tela).
    // Razão social e nome fantasia são iguais no cadastro; compara o nome normalizado
    // (o arquivo pode trazer o nome truncado) ou a raiz do CNPJ. O código tem prioridade.
    function procurarFornecedor(codigo, cnpj, nome) {
      const nomeNorm = normalizar(nome);
      const cnpjDig = String(cnpj || '').replace(/\D/g, '');
      let porCodigo = null;
      let porCnpj = null;
      let porNome = null;
      for (const f of fornecedores) {
        if (!porCodigo && codigo && String(f.codigo_fornecedor || '') === String(codigo)) {
          porCodigo = f;
        }
        if (!porCnpj && cnpjDig.length >= 8) {
          const cnpjBanco = digitos(f.cnpj_cpf);
          if (cnpjBanco && (cnpjBanco.startsWith(cnpjDig.slice(0, 8))
            || cnpjDig.startsWith(cnpjBanco.slice(0, 8)))) porCnpj = f;
        }
        if (!porNome && nomeNorm) {
          const alvo = normalizar(f.razao_social || f.nome_fantasia || '');
          if (alvo && (alvo === nomeNorm
            || (nomeNorm.length >= 10 && alvo.startsWith(nomeNorm))
            || (alvo.length >= 10 && nomeNorm.startsWith(alvo)))) porNome = f;
        }
      }
      return porCodigo || porCnpj || porNome || null;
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

      const XLSX = await import('../xlsx.full.min.js?v=20261209i');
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
      linhas = [];
      grupos = [];

      try {
        const brutos = await lerArquivo(arquivo);
        if (!brutos.length) throw new Error('A planilha está vazia.');

        const chaves = Object.keys(brutos[0]);
        const dePara = {};
        for (const [esperado, campo] of Object.entries(mapaColunas)) {
          const achado = chaves.find((c) => normalizar(c) === normalizar(esperado));
          if (achado) dePara[campo] = achado;
        }

        if (!dePara.sku && !dePara.ean) {
          throw new Error('Não encontrei as colunas CÓDIGO INTERNO DA LOJA ou EAN na primeira linha.');
        }
        if (!dePara.codigo_fornecedor && !dePara.descricao_fornecedor) {
          throw new Error('Não encontrei as colunas CÓDIGO DO FORNECEDOR ou DESCRIÇÃO DO FORNECEDOR na primeira linha.');
        }

        linhas = brutos.map((linha) => ({
          sku: converter(linha[dePara.sku], 'texto'),
          loja: converter(linha[dePara.loja], 'texto'),
          codigo_interno_fornecedor: converter(linha[dePara.codigo_interno_fornecedor], 'texto'),
          ean: converter(linha[dePara.ean], 'texto'),
          codigo_fornecedor: converter(linha[dePara.codigo_fornecedor], 'texto'),
          descricao_fornecedor: converter(linha[dePara.descricao_fornecedor], 'texto'),
          embalagem_venda: converter(linha[dePara.embalagem_venda], 'texto'),
          embalagem_compra: converter(linha[dePara.embalagem_compra], 'texto'),
          quantidade_embalagem: converter(linha[dePara.quantidade_embalagem], 'numero'),
        })).filter((l) => (l.sku || l.ean) && (l.codigo_fornecedor || l.descricao_fornecedor));

        if (!linhas.length) throw new Error('Nenhuma linha válida no arquivo.');

        // agrupa as linhas por fornecedor do arquivo
        const porGrupo = new Map();
        for (const l of linhas) {
          const div = dividirDescricaoFornecedor(l.descricao_fornecedor);
          const chave = l.codigo_fornecedor || normalizar(div.nome);
          let g = porGrupo.get(chave);
          if (!g) {
            g = { codigo: l.codigo_fornecedor, cnpj: div.cnpj, nome: div.nome, linhas: [] };
            porGrupo.set(chave, g);
          }
          g.linhas.push(l);
          l.grupo = g;
        }

        grupos = [...porGrupo.values()].map((g) => ({
          ...g,
          existente: procurarFornecedor(g.codigo, g.cnpj, g.nome),
        }));

        const novos = grupos.filter((g) => !g.existente).length;
        const lojas = [...new Set(linhas.map((l) => l.loja).filter(Boolean))];

        previa.innerHTML = `
          <p class="sub"><strong>${linhas.length}</strong> linha(s) reconhecida(s) ·
            <strong>${grupos.length}</strong> fornecedor(es) no arquivo ·
            <strong>${grupos.length - novos}</strong> já cadastrado(s) ·
            <strong>${novos}</strong> novo(s) (serão criados).</p>
          <p class="sub">Loja(s) do arquivo: ${lojas.length ? lojas.map(esc).join(' · ') : 'não informada'}.</p>
          <div class="tabela-rolagem" style="max-height:220px"><table>
            <thead><tr><th>CÓD. FORNEC.</th><th>FORNECEDOR (ARQUIVO)</th>
              <th>SITUAÇÃO</th><th>ITENS</th></tr></thead>
            <tbody>${grupos.slice(0, 10).map((g) => `<tr>
              <td class="mono">${esc(g.codigo || '—')}</td>
              <td>${esc(g.nome || '—')}</td>
              <td>${g.existente ? 'já cadastrado' : 'novo — será criado'}</td>
              <td class="num">${g.linhas.length}</td>
            </tr>`).join('')}</tbody>
          </table></div>
          ${grupos.length > 10 ? `<p class="sub">Mostrando 10 de ${grupos.length} fornecedores.</p>` : ''}`;

        botaoOk.disabled = !linhas.length;
      } catch (erro) {
        previa.innerHTML = `<p class="sub" style="color:#b3261e">${esc(erro.message)}</p>`;
      }
    });

    botaoCancelar.addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (botaoOk.textContent === 'Fechar') { fechar(); return; }
      botaoOk.disabled = true;
      botaoOk.textContent = 'Importando…';
      try {
        // 1) resolve produto_id pelo SKU ou EAN
        const skus = [...new Set(linhas.map((l) => l.sku).filter(Boolean))];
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

        // 2) fornecedores: grava o código nos existentes, cria os novos
        let criados = 0;
        let codigosGravados = 0;
        const idPorGrupo = new Map();
        for (const g of grupos) {
          if (g.existente) {
            idPorGrupo.set(g, g.existente.id);
            if (g.codigo && String(g.existente.codigo_fornecedor || '') !== String(g.codigo)) {
              // eslint-disable-next-line no-await-in-loop
              await atualizar('fornecedores', g.existente.id, { codigo_fornecedor: g.codigo });
              g.existente.codigo_fornecedor = g.codigo;
              codigosGravados += 1;
            }
          } else {
            // eslint-disable-next-line no-await-in-loop
            const novo = await criar('fornecedores', {
              razao_social: g.nome || `FORNECEDOR ${g.codigo || ''}`.trim(),
              nome_fantasia: g.nome || `FORNECEDOR ${g.codigo || ''}`.trim(),
              cnpj_cpf: g.cnpj || null,
              codigo_fornecedor: g.codigo || null,
            });
            fornecedores.push(novo);
            idPorGrupo.set(g, novo.id);
            criados += 1;
          }
        }

        // 3) vínculos (fornecedor, produto), sem duplicar os já existentes
        const pares = new Map();
        let semProduto = 0;
        for (const l of linhas) {
          const produtoId = mapaSku[l.sku] || mapaEan[l.ean] || null;
          if (!produtoId) { semProduto += 1; continue; }
          const fornecedorId = idPorGrupo.get(l.grupo);
          if (!fornecedorId) continue;
          pares.set(`${fornecedorId}|${produtoId}`,
            { fornecedor_id: fornecedorId, produto_id: produtoId });
        }

        const fornecedorIds = [...new Set([...pares.values()].map((p) => p.fornecedor_id))];
        const existentes = new Set();
        for (let i = 0; i < fornecedorIds.length; i += 200) {
          // eslint-disable-next-line no-await-in-loop
          const { data } = await sb.from('produto_por_fornecedor')
            .select('fornecedor_id, produto_id')
            .in('fornecedor_id', fornecedorIds.slice(i, i + 200));
          for (const v of data || []) existentes.add(`${v.fornecedor_id}|${v.produto_id}`);
        }

        const novos = [...pares.values()]
          .filter((p) => !existentes.has(`${p.fornecedor_id}|${p.produto_id}`));
        for (let i = 0; i < novos.length; i += 300) {
          // eslint-disable-next-line no-await-in-loop
          const { error } = await sb.from('produto_por_fornecedor')
            .insert(novos.slice(i, i + 300));
          if (error) throw new Error(error.message);
        }

        // Vínculos novos: as contagens em cache ficam desatualizadas.
        contagemVinculos.clear();

        previa.innerHTML = `
          <p class="sub"><strong>Importação concluída.</strong></p>
          <p class="sub">
            ${criados} fornecedor(es) criado(s) ·
            ${codigosGravados} código(s) de fornecedor gravado(s) ·
            ${novos.length} vínculo(s) criado(s) ·
            ${pares.size - novos.length} vínculo(s) já existente(s) ·
            ${semProduto} linha(s) sem produto no cadastro.</p>`;
        botaoOk.disabled = false;
        botaoOk.textContent = 'Fechar';
        botaoCancelar.hidden = true;
        ui.toast('Importação concluída.');
        if (atual) await selecionar(atual);
        else desenharSugestoes();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
        botaoOk.textContent = 'Importar';
      }
    });
  }

  // ------------------------------------------------------------ importar preço tabelado
  // Restaura a importação original da tabela Preço Tabelado (anterior à
  // importação 160027): substitui os itens do fornecedor selecionado.
  async function importarPlanilhaTabela() {
    if (!atual) {
      ui.toast('Selecione um fornecedor antes de importar o Preço Tabelado.', 'erro');
      return;
    }

    const { fechar, corpo } = ui.modal({
      titulo: 'Importar planilha — Preço Tabelado',
      largura: '760px',
      corpo: `
        <p class="sub" style="margin-top:0">
          Aceita <strong>.xlsx</strong>, <strong>.xls</strong> ou <strong>.csv</strong>.
          Colunas esperadas: CÓDIGO INTERNO DO CLAECK, DESCRIÇÃO DO CLAECK,
          CÓDIGO INTERNO DO FORNECEDOR, EAN, DESCRIÇÃO DO FORNECEDOR,
          VALOR CUSTO UNITÁRIO, VALOR VENDA UNITÁRIO TABELA, QUANTIDADE POR EMBALAGEM.<br>
          A importação <strong>substitui</strong> os itens atuais deste fornecedor
          na tabela Preço Tabelado.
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

      const XLSX = await import('../xlsx.full.min.js?v=20261209i');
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
  botaoImportarProdutosGeral?.addEventListener('click', importarPlanilha);
  botaoImportarGeral?.addEventListener('click', importarPlanilhaTabela);
  botaoTabelaImportar?.addEventListener('click', importarPlanilhaTabela);
  botaoExportarProdutos?.addEventListener('click', exportarProdutos);
  botaoTabelaExportar?.addEventListener('click', exportarTabela);

  // ------------------------------------------------------------ adicionar produto
  botaoAdicionar?.addEventListener('click', async () => {
    if (!atual) return;

    // Vínculos deste fornecedor, buscados na hora (antes vinham de um mapa
    // com todos os 54 mil vínculos carregado na abertura da tela).
    let ligados = new Set();
    try {
      const vinculos = await listarTudo('produto_por_fornecedor', {
        select: 'produto_id', eq: { fornecedor_id: atual.id },
      });
      ligados = new Set(vinculos.map((v) => v.produto_id));
    } catch (erro) { ui.toast(erro.message, 'erro'); return; }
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
        contagemVinculos.delete(atual.id);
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
  carregarFornecedores();
}
