// Produtos por fornecedor: pesquisa por código (CNPJ/CPF) ou descrição.
import { sb, listar, criar, excluir } from '../api.js?v=20261206b';
import * as ui from '../ui.js?v=20261206b';

const esc = ui.esc;
const TAMANHO = 100;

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
  let encontrados = fornecedores.slice(0, 0);
  let produtosAtuais = [];
  let carregandoProdutos = false;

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

    <div class="cartao">
      <div class="cartao-topo">
        <h2 id="titulo-fornecedor">Nenhum fornecedor selecionado</h2>
        ${podeEditar ? '<button type="button" class="botao-primario" id="adicionar" hidden>Adicionar produto</button>' : ''}
      </div>
      <div id="produtos">
        ${ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.')}
      </div>
    </div>`;

  const campoCodigo = raiz.querySelector('#busca-codigo');
  const campoDescricao = raiz.querySelector('#busca-descricao');
  const campoSituacao = raiz.querySelector('#situacao');
  const alvoSugestoes = raiz.querySelector('#sugestoes');
  const alvoProdutos = raiz.querySelector('#produtos');
  const tituloFornecedor = raiz.querySelector('#titulo-fornecedor');
  const botaoAdicionar = raiz.querySelector('#adicionar');
  const contagem = raiz.querySelector('#contagem');

  const digitos = (v) => String(v ?? '').replace(/\D/g, '');

  function filtrar() {
    const codigo = campoCodigo.value.trim();
    const descricao = campoDescricao.value.trim().toLowerCase();
    const codigoDigitos = digitos(codigo);

    return fornecedores.filter((f) => {
      if (codigoDigitos) {
        const alvo = digitos(f.cnpj_cpf);
        if (!alvo.includes(codigoDigitos)) return false;
      }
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
      selecionar(encontrados[0]);
      alvoSugestoes.innerHTML = '';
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
        const f = fornecedores.find((x) => x.id === b.dataset.escolher);
        selecionar(f);
      });
    }
  }

  async function selecionar(fornecedor) {
    atual = fornecedor;
    produtosAtuais = [];

    if (!fornecedor) {
      tituloFornecedor.textContent = 'Nenhum fornecedor selecionado';
      if (botaoAdicionar) botaoAdicionar.hidden = true;
      alvoProdutos.innerHTML = ui.vazio('Pesquise o fornecedor pelo código ou pela descrição.');
      return;
    }

    tituloFornecedor.textContent = `${fornecedor.cnpj_cpf || ''} ${fornecedor.razao_social || ''}`.trim();
    if (botaoAdicionar) botaoAdicionar.hidden = false;
    alvoProdutos.innerHTML = '<p class="carregando">Carregando produtos…</p>';

    carregandoProdutos = true;
    try {
      const { data, error } = await sb
        .from('produto_por_fornecedor')
        .select('id, produtos!inner(id, sku, ean, descricao, unidade, ativo, '
          + 'arm_categorias(descricao), arm_marcas(descricao))')
        .eq('fornecedor_id', fornecedor.id)
        .order('id', { ascending: true })
        .limit(500);

      if (error) throw new Error(error.message);
      produtosAtuais = data || [];
    } catch (erro) {
      alvoProdutos.innerHTML = `<p class="sub">${esc(erro.message)}</p>`;
      carregandoProdutos = false;
      return;
    }
    carregandoProdutos = false;

    desenharProdutos();
  }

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
      <div class="sub" style="margin-bottom:8px">
        ${filtrados.length} produto(s) deste fornecedor</div>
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
          const fornecedor = atual;
          await selecionar(fornecedor);
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }
  }

  for (const campo of [campoCodigo, campoDescricao]) {
    campo.addEventListener('input', desenharSugestoes);
  }
  campoSituacao.addEventListener('change', desenharProdutos);

  // ---------------------------------------------------------------- adicionar produto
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

  desenharSugestoes();
}
