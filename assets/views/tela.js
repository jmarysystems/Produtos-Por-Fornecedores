// Produtos por fornecedor: pesquisa, vínculos e preço tabelado (importação de planilha).
import { sb, listar, listarTudo, criar, atualizar, excluir } from '../api.js?v=20261209a';
import * as ui from '../ui.js?v=20261207a';


// ---------------------------------------------------------------------------
// Análise de Compra: relatório "Análise de Estoque Por Fornecedor", igual ao
// Alto Giro de Produtos por Estabelecimento (Relatórios), mas usando apenas
// os produtos do fornecedor selecionado. Sem exclusão de categoria (entra
// hortifruti também); só itens de taxa/ajuste (TX ) ficam fora, como no
// Alto Giro. O HTML é publicado no repositório temporário e aberto em nova aba.
// ---------------------------------------------------------------------------

// analise-compra-puro:inicio
// ------------------------------------------- meses de referência (3 últimos completos)
function mesesReferencia() {
  const hoje = new Date();
  let ano = hoje.getFullYear();
  let mes = hoje.getMonth();
  const meses = [];
  for (let i = 3; i >= 1; i -= 1) {
    let m = mes - i;
    let a = ano;
    while (m < 0) { m += 12; a -= 1; }
    meses.push({ ano: a, mes: m + 1 });
  }
  return meses;
}

const NOME_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function rotuloMeses(meses) {
  return meses.map(({ ano, mes }) => `${NOME_MES[mes - 1]}/${ano}`).join(', ');
}

function cobertura(estoque, mediaDiaria) {
  if (!(mediaDiaria > 0)) return null;
  return estoque / mediaDiaria;
}

function statusCob(cob) {
  if (cob === null || cob === undefined) return 'SEM VENDA';
  if (cob < 0) return 'RUPTURA';
  if (cob < 7) return 'CRÍTICO';
  if (cob < 15) return 'BAIXO';
  if (cob <= 45) return 'OK';
  return 'EXCESSO';
}

function qtdCompra(estoque, mediaDiaria, unidade) {
  const alvo = mediaDiaria * 5 - estoque;
  if (alvo <= 0) return 0;
  if (unidade === 'UN') return Math.ceil(alvo);
  return Math.round(alvo * 1000) / 1000;
}

// ------------------------------------------- análise (mesmas regras do Alto Giro)
function analisarFornecedor(dados, meses) {
  const { vendas, vinculos, mapaLoja, mapaProduto } = dados;
  const nMeses = meses.length;
  const dias = nMeses * 30;

  // agrega vendas por (loja, produto)
  const vendaPorChave = new Map();
  for (const v of vendas) {
    const chave = `${v.loja_id}|${v.produto_id}`;
    let agg = vendaPorChave.get(chave);
    if (!agg) {
      agg = { qtd3m: 0, venda3m: 0 };
      vendaPorChave.set(chave, agg);
    }
    agg.qtd3m += Number(v.quantidade) || 0;
    agg.venda3m += Number(v.valor_venda) || 0;
  }

  // estoque por (loja, produto)
  const estoquePorChave = new Map();
  for (const v of vinculos) {
    estoquePorChave.set(`${v.loja_id}|${v.produto_id}`, {
      estoque: Number(v.estoque) || 0,
      preco_online: v.preco_online == null ? null : Number(v.preco_online),
      custo_reposicao: v.custo_reposicao == null ? null : Number(v.custo_reposicao),
    });
  }

  // universo: todos os produtos do fornecedor (inclusive sem venda no
  // período), exceto itens de taxa/ajuste (TX ), como no Alto Giro
  const universo = [];
  let nExcluidosTx = 0;
  for (const info of mapaProduto.values()) {
    if (String(info.descricao || '').trim().toUpperCase().startsWith('TX ')) {
      nExcluidosTx += 1;
      continue;
    }
    const p = {
      sku: info.sku, descricao: info.descricao, unidade: info.unidade,
      categoria: info.categoria || 'SEM CATEGORIA',
      qtd3m: 0, venda3m: 0, estoque_total: 0, lojas: {},
    };
    for (const [lojaId, lojaNome] of mapaLoja) {
      const chave = `${lojaId}|${info.id}`;
      const agg = vendaPorChave.get(chave);
      const est = estoquePorChave.get(chave);
      if (!agg && !est) continue;
      const qtd3m = agg ? agg.qtd3m : 0;
      const venda3m = agg ? agg.venda3m : 0;
      const estoque = est ? est.estoque : 0;
      p.qtd3m += qtd3m;
      p.venda3m += venda3m;
      p.estoque_total += estoque;
      p.lojas[lojaNome] = {
        qtd3m, venda3m, estoque,
        sem_vinculo: !est,
        preco_online: est ? est.preco_online : null,
        custo_reposicao: est ? est.custo_reposicao : null,
        media_mensal: qtd3m / nMeses,
        media_diaria: qtd3m / dias,
      };
    }
    p.media_mensal = p.qtd3m / nMeses;
    p.media_diaria = p.qtd3m / dias;
    p.cobertura = cobertura(p.estoque_total, p.media_diaria);
    p.status_geral = statusCob(p.cobertura);
    for (const lj of Object.values(p.lojas)) {
      lj.cobertura = cobertura(lj.estoque, lj.media_diaria);
      lj.status = statusCob(lj.cobertura);
    }
    universo.push(p);
  }

  // categorias com venda e top 10 do fornecedor em cada categoria
  const porCat = new Map();
  for (const p of universo) {
    if (!(p.qtd3m > 0)) continue;
    if (!porCat.has(p.categoria)) porCat.set(p.categoria, []);
    porCat.get(p.categoria).push(p);
  }
  const top10 = new Map();
  for (const [cat, lista] of porCat) {
    lista.sort((x, y) => (y.qtd3m - x.qtd3m) || (x.sku < y.sku ? -1 : 1));
    top10.set(cat, lista.slice(0, 10));
  }

  // compras: cobertura < 5 dias
  const compras = [];
  for (const p of universo) {
    for (const [loja, lj] of Object.entries(p.lojas)) {
      if (!(lj.media_diaria > 0)) continue;
      if (lj.cobertura === null || lj.cobertura >= 5) continue;
      const q = qtdCompra(lj.estoque, lj.media_diaria, p.unidade);
      let custo = null;
      if (lj.custo_reposicao != null && lj.custo_reposicao > 0) custo = lj.custo_reposicao;
      else if (lj.preco_online != null && lj.preco_online > 0) custo = lj.preco_online;
      compras.push({
        sku: p.sku, descricao: p.descricao, unidade: p.unidade,
        categoria: p.categoria, loja, estoque: lj.estoque,
        media_mensal: lj.media_mensal, media_diaria: lj.media_diaria,
        cobertura: lj.cobertura, status: lj.status, qtd_sugerida: q,
        custo_unit: custo, valor_compra: custo ? q * custo : null,
        sem_vinculo: lj.sem_vinculo,
      });
    }
  }
  compras.sort((a, b) => ((b.valor_compra || 0) - (a.valor_compra || 0))
    || (a.cobertura - b.cobertura));

  // transferências: origem EXCESSO (>45d) -> destino < 5 dias
  const transferencias = [];
  for (const p of universo) {
    const entradas = Object.entries(p.lojas);
    const destinos = entradas.filter(([, lj]) => lj.media_diaria > 0
      && lj.cobertura !== null && lj.cobertura < 5);
    const origens = entradas.filter(([, lj]) => lj.media_diaria > 0
      && lj.cobertura !== null && lj.cobertura > 45);
    for (const [dn, d] of destinos) {
      for (const [on, o] of origens) {
        if (dn === on) continue;
        const need = d.media_diaria * 5 - d.estoque;
        const surplus = o.estoque - o.media_diaria * 30;
        let q = Math.min(need, surplus);
        if (q <= 0) continue;
        if (p.unidade === 'UN') {
          q = Math.floor(q);
          if (q <= 0) continue;
        } else {
          q = Math.round(q * 1000) / 1000;
        }
        let preco = d.preco_online || o.preco_online || null;
        if (preco !== null && preco <= 0) preco = null;
        transferencias.push({
          sku: p.sku, descricao: p.descricao, unidade: p.unidade,
          categoria: p.categoria, origem: on, destino: dn,
          estoque_origem: o.estoque, cobertura_origem: o.cobertura,
          estoque_destino: d.estoque, cobertura_destino: d.cobertura,
          qtd: q, preco_online: preco, valor: preco ? q * preco : null,
        });
      }
    }
  }
  transferencias.sort((a, b) => ((b.valor || 0) - (a.valor || 0))
    || (a.cobertura_destino - b.cobertura_destino));

  // resumo por loja
  const resumoLoja = {};
  for (const loja of [...mapaLoja.values()].sort()) {
    const itens = compras.filter((c) => c.loja === loja);
    const tin = transferencias.filter((t) => t.destino === loja);
    const tout = transferencias.filter((t) => t.origem === loja);
    let venda3m = 0; let qtd3m = 0; let estoqueTotal = 0; let valorEstoque = 0;
    let criticos = 0; let baixos = 0; let excessos = 0;
    for (const p of universo) {
      const lj = p.lojas[loja];
      if (!lj) continue;
      venda3m += lj.venda3m; qtd3m += lj.qtd3m; estoqueTotal += lj.estoque;
      valorEstoque += lj.estoque * (lj.custo_reposicao || 0);
      if (lj.status === 'CRÍTICO' || lj.status === 'RUPTURA') criticos += 1;
      if (lj.status === 'BAIXO') baixos += 1;
      if (lj.status === 'EXCESSO') excessos += 1;
    }
    resumoLoja[loja] = {
      venda3m, qtd3m, estoque_total: estoqueTotal,
      valor_estoque_custo: valorEstoque, criticos, baixos, excessos,
      n_compras: itens.length,
      valor_compras: itens.reduce((s, c) => s + (c.valor_compra || 0), 0),
      n_transf_in: tin.length,
      valor_transf_in: tin.reduce((s, t) => s + (t.valor || 0), 0),
      n_transf_out: tout.length,
      valor_transf_out: tout.reduce((s, t) => s + (t.valor || 0), 0),
    };
  }

  // resumo por categoria
  const resumoCategoria = [...porCat.entries()]
    .sort(([, a], [, b]) => b.reduce((s, p) => s + p.qtd3m, 0) - a.reduce((s, p) => s + p.qtd3m, 0))
    .map(([categoria, lista]) => {
      const top = top10.get(categoria);
      return {
        categoria,
        n_produtos_venda: lista.length,
        qtd3m: lista.reduce((s, p) => s + p.qtd3m, 0),
        venda3m: lista.reduce((s, p) => s + p.venda3m, 0),
        estoque_top10: top.reduce((s, p) => s + p.estoque_total, 0),
        qtd3m_top10: top.reduce((s, p) => s + p.qtd3m, 0),
        top10: top.map((p) => ({
          sku: p.sku, descricao: p.descricao, unidade: p.unidade,
          qtd3m: p.qtd3m, venda3m: p.venda3m, media_mensal: p.media_mensal,
          estoque_total: p.estoque_total, cobertura: p.cobertura,
          status_geral: p.status_geral,
          criticos: Object.values(p.lojas).filter((lj) => lj.status === 'CRÍTICO'
            || lj.status === 'RUPTURA').length,
          lojas: p.lojas,
        })),
      };
    });

  return {
    n_produtos_fornecedor: mapaProduto.size,
    n_excluidos_tx: nExcluidosTx,
    n_categorias_com_venda: porCat.size,
    n_produtos_universo: universo.length,
    n_compras: compras.length,
    valor_compras_total: compras.reduce((s, c) => s + (c.valor_compra || 0), 0),
    n_transferencias: transferencias.length,
    valor_transferencias_total: transferencias.reduce((s, t) => s + (t.valor || 0), 0),
    top10_compra: compras.slice(0, 10),
    top10_transferencia: transferencias.slice(0, 10),
    todas_compras: compras,
    todas_transferencias: transferencias,
    resumo_loja: resumoLoja,
    resumo_categoria: resumoCategoria,
  };
}

// ------------------------------------------- montagem do HTML do relatório
function lojaCurta(nome) {
  const partes = String(nome || '').split(' - ');
  if (partes.length < 2) return nome;
  const num = partes[0].replace('LOJA ', 'L');
  const cidade = partes.slice(1).join(' - ').toLowerCase()
    .replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  return `${num} - ${cidade}`;
}

function brNum(x, dec = 2) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return Number(x).toLocaleString('pt-BR', {
    minimumFractionDigits: dec, maximumFractionDigits: dec,
  });
}

function brReais(x) {
  if (x === null || x === undefined) return '—';
  return `R$ ${brNum(x, 2)}`;
}

function brCob(c) {
  if (c === null || c === undefined) return '—';
  return `${brNum(c, 1)} d`;
}

function badgeHtml(status) {
  const cores = {
    RUPTURA: '#7f1d1d', 'CRÍTICO': '#dc2626', BAIXO: '#ea580c',
    OK: '#15803d', EXCESSO: '#1d4ed8', 'SEM VENDA': '#64748b',
  };
  const cor = cores[status] || '#64748b';
  return `<span style="display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;`
    + `background:${cor};font-size:11px;font-weight:700">${status}</span>`;
}

function montarHtmlAnaliseFornecedor(a, meta) {
  const lojasOrdem = Object.keys(a.resumo_loja).sort();
  const nCrit = a.todas_compras.filter((c) => c.status === 'CRÍTICO'
    || c.status === 'RUPTURA').length;

  // ---------- aba Lojas
  let lojasHtml = `<table><thead><tr><th>Loja</th><th>Venda ${meta.mesesLabel} (R$)</th>`
    + `<th>Qtd vendida</th><th>Estoque (un)</th><th>Estoque a custo (R$)</th>`
    + `<th>Críticos</th><th>Baixos</th><th>Excesso</th>`
    + `<th>Compras (nº / R$)</th><th>Transf. entrada (nº / R$)</th><th>Transf. saída (nº / R$)</th>`
    + `</tr></thead><tbody>`;
  for (const loja of lojasOrdem) {
    const r = a.resumo_loja[loja];
    lojasHtml += `<tr><td><b>${lojaCurta(loja)}</b></td>`
      + `<td class="num">${brReais(r.venda3m)}</td>`
      + `<td class="num">${brNum(r.qtd3m, 0)}</td>`
      + `<td class="num">${brNum(r.estoque_total, 0)}</td>`
      + `<td class="num">${brReais(r.valor_estoque_custo)}</td>`
      + `<td class="num" style="color:#dc2626;font-weight:700">${r.criticos}</td>`
      + `<td class="num" style="color:#ea580c;font-weight:700">${r.baixos}</td>`
      + `<td class="num" style="color:#1d4ed8;font-weight:700">${r.excessos}</td>`
      + `<td class="num">${r.n_compras} / ${brReais(r.valor_compras)}</td>`
      + `<td class="num">${r.n_transf_in} / ${brReais(r.valor_transf_in)}</td>`
      + `<td class="num">${r.n_transf_out} / ${brReais(r.valor_transf_out)}</td></tr>`;
  }
  lojasHtml += `</tbody></table><p class="nota">Venda e estoque acima consideram apenas os produtos `
    + `deste fornecedor. Críticos = cobertura abaixo de 7 dias (inclui ruptura/estoque negativo). `
    + `Baixos = 7 a 15 dias. Excesso = acima de 45 dias.</p>`;

  for (const loja of lojasOrdem) {
    const itens = a.todas_compras.filter((c) => c.loja === loja).slice(0, 10);
    const tin = a.todas_transferencias.filter((t) => t.destino === loja);
    const tout = a.todas_transferencias.filter((t) => t.origem === loja);
    lojasHtml += `<h3>${lojaCurta(loja)} — maiores necessidades de compra</h3>`;
    if (itens.length) {
      lojasHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
        + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
        + `<th>Qtd sugerida</th><th>Valor compra</th></tr></thead><tbody>`;
      itens.forEach((c, i) => {
        lojasHtml += `<tr><td>${i + 1}</td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
          + `<td class="num">${brNum(c.estoque, 0)}</td><td class="num">${brNum(c.media_mensal, 0)}</td>`
          + `<td class="num">${brCob(c.cobertura)}</td><td>${badgeHtml(c.status)}</td>`
          + `<td class="num">${brNum(c.qtd_sugerida, 0)} ${c.unidade}</td>`
          + `<td class="num">${brReais(c.valor_compra)}</td></tr>`;
      });
      lojasHtml += `</tbody></table>`;
    } else {
      lojasHtml += `<p class="nota">Nenhum produto do fornecedor com cobertura abaixo de 5 dias nesta loja.</p>`;
    }
    lojasHtml += `<h3>${lojaCurta(loja)} — transferências</h3>`;
    if (tin.length || tout.length) {
      lojasHtml += `<table><thead><tr><th>Tipo</th><th>SKU</th><th>Produto</th><th>De</th><th>Para</th>`
        + `<th>Qtd</th><th>Valor</th></tr></thead><tbody>`;
      for (const t of tin) {
        lojasHtml += `<tr><td>Receber</td><td>${t.sku}</td><td>${t.descricao}</td>`
          + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
          + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
      }
      for (const t of tout) {
        lojasHtml += `<tr><td>Enviar</td><td>${t.sku}</td><td>${t.descricao}</td>`
          + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
          + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
      }
      lojasHtml += `</tbody></table>`;
    } else {
      lojasHtml += `<p class="nota">Nenhuma transferência sugerida envolvendo esta loja.</p>`;
    }
  }

  // ---------- aba Categorias
  let catHtml = `<table><thead><tr><th>Categoria</th><th>Produtos com venda</th>`
    + `<th>Qtd vendida</th><th>Venda (R$)</th><th>Qtd top 10</th>`
    + `<th>Estoque top 10</th></tr></thead><tbody>`;
  for (const c of a.resumo_categoria) {
    catHtml += `<tr><td><b>${c.categoria}</b></td><td class="num">${c.n_produtos_venda}</td>`
      + `<td class="num">${brNum(c.qtd3m, 0)}</td><td class="num">${brReais(c.venda3m)}</td>`
      + `<td class="num">${brNum(c.qtd3m_top10, 0)}</td><td class="num">${brNum(c.estoque_top10, 0)}</td></tr>`;
  }
  catHtml += `</tbody></table>`;
  for (const c of a.resumo_categoria) {
    catHtml += `<h3>${c.categoria} — top 10 mais vendidos</h3>`;
    catHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Un</th>`
      + `<th>Qtd</th><th>Venda (R$)</th><th>Média mensal</th>`
      + `<th>Estoque total</th><th>Cobertura geral</th><th>Status</th><th>Lojas críticas</th></tr></thead><tbody>`;
    c.top10.forEach((p, i) => {
      catHtml += `<tr><td>${i + 1}</td><td>${p.sku}</td><td>${p.descricao}</td><td>${p.unidade}</td>`
        + `<td class="num">${brNum(p.qtd3m, 0)}</td><td class="num">${brReais(p.venda3m)}</td>`
        + `<td class="num">${brNum(p.media_mensal, 0)}</td><td class="num">${brNum(p.estoque_total, 0)}</td>`
        + `<td class="num">${brCob(p.cobertura)}</td><td>${badgeHtml(p.status_geral)}</td>`
        + `<td class="num">${p.criticos} de 4</td></tr>`;
    });
    catHtml += `</tbody></table>`;
    catHtml += `<details><summary>Ver cobertura por loja dos 10 produtos</summary>`;
    catHtml += `<table><thead><tr><th>SKU</th><th>Produto</th><th>Loja</th>`
      + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th></tr></thead><tbody>`;
    for (const p of c.top10) {
      for (const loja of lojasOrdem) {
        const lj = p.lojas[loja];
        if (!lj) {
          catHtml += `<tr><td>${p.sku}</td><td>${p.descricao}</td><td>${lojaCurta(loja)}</td>`
            + `<td class="num">—</td><td class="num">—</td><td class="num">—</td><td>sem venda no período</td></tr>`;
          continue;
        }
        const extra = lj.sem_vinculo ? ' (sem vínculo)' : '';
        catHtml += `<tr><td>${p.sku}</td><td>${p.descricao}</td><td>${lojaCurta(loja)}${extra}</td>`
          + `<td class="num">${brNum(lj.estoque, 0)}</td><td class="num">${brNum(lj.media_mensal, 0)}</td>`
          + `<td class="num">${brCob(lj.cobertura)}</td><td>${badgeHtml(lj.status)}</td></tr>`;
      }
    }
    catHtml += `</tbody></table></details>`;
  }

  // ---------- aba TOP 10 Compra
  let compraHtml = `<p class="nota">Critério: produtos do fornecedor com cobertura abaixo de 5 dias. `
    + `Quantidade sugerida = o necessário para chegar a 5 dias de cobertura. Valor = quantidade × custo de reposição `
    + `(quando o custo é inválido, usa o preço on-line; sem custo válido o valor fica em branco). `
    + `Total de candidatos: <b>${a.n_compras}</b>, somando <b>${brReais(a.valor_compras_total)}</b> em compras sugeridas.</p>`;
  compraHtml += `<h3>TOP 10 — comprar (por valor)</h3>`;
  compraHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th><th>Loja</th>`
    + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
    + `<th>Qtd sugerida</th><th>Custo unit. (R$)</th><th>Valor compra (R$)</th></tr></thead><tbody>`;
  a.top10_compra.forEach((c, i) => {
    compraHtml += `<tr><td><b>${i + 1}</b></td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
      + `<td>${lojaCurta(c.loja)}</td><td class="num">${brNum(c.estoque, 0)}</td>`
      + `<td class="num">${brNum(c.media_mensal, 0)}</td><td class="num">${brCob(c.cobertura)}</td>`
      + `<td>${badgeHtml(c.status)}</td><td class="num"><b>${brNum(c.qtd_sugerida, 0)} ${c.unidade}</b></td>`
      + `<td class="num">${c.custo_unit ? brNum(c.custo_unit) : '—'}</td>`
      + `<td class="num"><b>${brReais(c.valor_compra)}</b></td></tr>`;
  });
  compraHtml += `</tbody></table>`;
  compraHtml += `<p class="nota">Soma do TOP 10: <b>${brReais(a.top10_compra.reduce((s, c) => s + (c.valor_compra || 0), 0))}</b></p>`;
  const lojasCompra = lojasOrdem.filter((loja) => a.todas_compras.some((c) => c.loja === loja));
  const categoriasCompra = [...new Set(a.todas_compras.map((c) => c.categoria))].sort();
  compraHtml += `<details><summary>Ver lista completa de compras sugeridas (${a.n_compras} itens)</summary>`;
  compraHtml += `<div class="filtros">`
    + `<label>Loja <select id="filtro-compra-loja"><option value="">Todas</option>`
    + lojasCompra.map((loja) => `<option value="${loja}">${lojaCurta(loja)}</option>`).join('')
    + `</select></label>`
    + `<label>Categoria <select id="filtro-compra-categoria"><option value="">Todas</option>`
    + categoriasCompra.map((cat) => `<option value="${cat}">${cat}</option>`).join('')
    + `</select></label>`
    + `<span class="nota" id="compras-filtro-resumo" style="border-left:none;background:none;padding:0">`
    + `${a.n_compras} de ${a.n_compras} itens &middot; soma <b>${brReais(a.valor_compras_total)}</b></span></div>`;
  compraHtml += `<table id="tabela-compras-completa"><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th><th>Loja</th>`
    + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
    + `<th>Qtd sugerida</th><th>Valor compra (R$)</th></tr></thead><tbody>`;
  a.todas_compras.forEach((c, i) => {
    compraHtml += `<tr data-loja="${c.loja}" data-categoria="${c.categoria}" data-valor="${c.valor_compra || 0}"><td>${i + 1}</td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
      + `<td>${lojaCurta(c.loja)}</td><td class="num">${brNum(c.estoque, 0)}</td>`
      + `<td class="num">${brNum(c.media_mensal, 0)}</td><td class="num">${brCob(c.cobertura)}</td>`
      + `<td>${badgeHtml(c.status)}</td><td class="num">${brNum(c.qtd_sugerida, 0)} ${c.unidade}</td>`
      + `<td class="num">${brReais(c.valor_compra)}</td></tr>`;
  });
  compraHtml += `</tbody></table></details>`;

  // ---------- aba TOP 10 Transferência
  let transfHtml = `<p class="nota">Critério: produto do fornecedor com uma loja em situação crítica `
    + `(cobertura abaixo de 5 dias) e outra com excesso (acima de 45 dias). Quantidade = o menor entre `
    + `o necessário para a loja destino chegar a 5 dias e o excedente da loja origem acima de 30 dias. `
    + `Total de oportunidades: <b>${a.n_transferencias}</b>, somando <b>${brReais(a.valor_transferencias_total)}</b> em mercadoria movimentada.</p>`;
  transfHtml += `<h3>TOP 10 — transferir (por valor)</h3>`;
  transfHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
    + `<th>De (origem)</th><th>Estoque / cobertura origem</th>`
    + `<th>Para (destino)</th><th>Estoque / cobertura destino</th>`
    + `<th>Qtd</th><th>Valor (R$)</th></tr></thead><tbody>`;
  a.top10_transferencia.forEach((t, i) => {
    transfHtml += `<tr><td><b>${i + 1}</b></td><td>${t.sku}</td><td>${t.descricao}</td><td>${t.categoria}</td>`
      + `<td>${lojaCurta(t.origem)}</td><td class="num">${brNum(t.estoque_origem, 0)} / ${brCob(t.cobertura_origem)}</td>`
      + `<td>${lojaCurta(t.destino)}</td><td class="num">${brNum(t.estoque_destino, 0)} / ${brCob(t.cobertura_destino)}</td>`
      + `<td class="num"><b>${brNum(t.qtd, 0)} ${t.unidade}</b></td><td class="num"><b>${brReais(t.valor)}</b></td></tr>`;
  });
  transfHtml += `</tbody></table>`;
  transfHtml += `<p class="nota">Soma do TOP 10: <b>${brReais(a.top10_transferencia.reduce((s, t) => s + (t.valor || 0), 0))}</b></p>`;
  if (a.todas_transferencias.length > 10) {
    transfHtml += `<details><summary>Ver lista completa de transferências sugeridas (${a.n_transferencias} itens)</summary>`;
    transfHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
      + `<th>De</th><th>Para</th><th>Qtd</th><th>Valor (R$)</th></tr></thead><tbody>`;
    a.todas_transferencias.forEach((t, i) => {
      transfHtml += `<tr><td>${i + 1}</td><td>${t.sku}</td><td>${t.descricao}</td><td>${t.categoria}</td>`
        + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
        + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
    });
    transfHtml += `</tbody></table></details>`;
  }

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Análise de Estoque Por Fornecedor - ${meta.tituloFornecedor} | Claeck Supermercados</title>
<style>
*{box-sizing:border-box} body{font-family:'Segoe UI',system-ui,Arial,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}
header{background:#0b2a4a;color:#fff;padding:26px 32px}
header h1{margin:0;font-size:26px} header p{margin:6px 0 0;color:#cbd5e1;font-size:14px}
.wrap{max-width:1240px;margin:0 auto;padding:20px 16px 48px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.card .k{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.5px}
.card .v{font-size:26px;font-weight:800;margin-top:4px} .card .s{font-size:12px;color:#64748b;margin-top:2px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0}
.tabs button{border:1px solid #cbd5e1;background:#fff;padding:10px 18px;border-radius:8px 8px 0 0;cursor:pointer;font-size:14px;font-weight:600;color:#334155}
.tabs button.ativa{background:#0b2a4a;color:#fff;border-color:#0b2a4a}
.painel{background:#fff;border-radius:0 10px 10px 10px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.painel.oculto{display:none}
h2{font-size:19px;margin:4px 0 12px} h3{font-size:15px;margin:22px 0 8px;color:#0b2a4a}
table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0}
th,td{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#f8fafc;color:#475569;font-size:12px;text-transform:uppercase}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr:hover td{background:#f8fafc}
.nota{font-size:12.5px;color:#64748b;background:#f8fafc;border-left:3px solid #0b2a4a;padding:10px 12px;border-radius:4px}
details{margin:10px 0} summary{cursor:pointer;font-weight:700;color:#0b2a4a;font-size:13px;padding:6px 0}
.filtros{display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin:10px 0}
.filtros label{font-size:13px;font-weight:600;color:#334155}
.filtros select{padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-left:4px}
.metodo{font-size:13px;line-height:1.6}
.metodo li{margin:3px 0}
@media(max-width:760px){.cards{grid-template-columns:1fr 1fr} header h1{font-size:20px}}
</style>
</head>
<body>
<header>
<h1>Análise de Estoque Por Fornecedor - ${meta.tituloFornecedor}</h1>
<p>Produtos por Fornecedor &middot; Claeck Supermercados &middot; Vendas de ${meta.mesesLabel} &middot; Estoque atual em ${meta.dataEstoque} &middot; Gerado em ${meta.dataGeracao}</p>
</header>
<div class="wrap">
<div class="cards">
<div class="card"><div class="k">Produtos analisados</div><div class="v">${a.n_produtos_universo}</div><div class="s">de ${a.n_produtos_fornecedor} produtos do fornecedor &middot; ${a.n_categorias_com_venda} categorias com venda</div></div>
<div class="card"><div class="k">Itens em situação crítica</div><div class="v" style="color:#dc2626">${nCrit}</div><div class="s">cobertura abaixo de 7 dias (inclui ruptura)</div></div>
<div class="card"><div class="k">Compras sugeridas</div><div class="v">${a.n_compras}</div><div class="s">${brReais(a.valor_compras_total)} em custo estimado</div></div>
<div class="card"><div class="k">Transferências possíveis</div><div class="v">${a.n_transferencias}</div><div class="s">${brReais(a.valor_transferencias_total)} em mercadoria</div></div>
</div>

<div class="tabs">
<button class="ativa" data-aba="lojas">Lojas</button>
<button data-aba="categorias">Categorias</button>
<button data-aba="compra">TOP 10 Compra</button>
<button data-aba="transferencia">TOP 10 Transferência</button>
<button data-aba="metodo">Metodologia</button>
</div>

<div class="painel" id="painel-lojas">
<h2>Visão por loja</h2>
${lojasHtml}
</div>

<div class="painel oculto" id="painel-categorias">
<h2>Top 10 mais vendidos por categoria</h2>
${catHtml}
</div>

<div class="painel oculto" id="painel-compra">
<h2>TOP 10 — produtos que precisam ser comprados</h2>
${compraHtml}
</div>

<div class="painel oculto" id="painel-transferencia">
<h2>TOP 10 — transferências entre lojas</h2>
${transfHtml}
</div>

<div class="painel oculto" id="painel-metodo">
<h2>Metodologia e leitura do relatório</h2>
<div class="metodo">
<ul>
<li><b>Base de vendas:</b> produto_vendas_mensais, meses de <b>${meta.mesesLabel}</b> (3 meses completos com quantidade e valor).</li>
<li><b>Estoque atual:</b> produto_por_estabelecimento, posição de <b>${meta.dataEstoque}</b>.</li>
<li><b>Venda média mensal</b> = quantidade vendida nos 3 meses ÷ 3. <b>Venda média diária</b> = média mensal ÷ 30.</li>
<li><b>Cobertura (dias)</b> = estoque atual ÷ venda média diária. É o número de dias que o estoque dura no ritmo atual de venda.</li>
<li><b>Classificação:</b> RUPTURA (estoque negativo), CRÍTICO (menos de 7 dias), BAIXO (7 a 15 dias), OK (15 a 45 dias), EXCESSO (mais de 45 dias), SEM VENDA (sem venda no período na loja).</li>
<li><b>Produtos analisados:</b> todos os produtos ligados ao fornecedor <b>${meta.tituloFornecedor}</b> no cadastro Produtos por Fornecedor (${a.n_produtos_universo} produtos analisados, em ${a.n_categorias_com_venda} categorias com venda). Diferente do relatório Alto Giro, aqui não há corte de top 10 nem exclusão de categoria — entram todos os produtos do fornecedor, inclusive hortifruti. Só itens de taxa/ajuste (descrição começando com “TX ”, ex.: TX OUTROS) ficam fora, porque não são produtos compráveis${a.n_excluidos_tx ? ` (${a.n_excluidos_tx} excluído(s) neste fornecedor)` : ''}.</li>
<li><b>Compra sugerida:</b> para produto do fornecedor com cobertura abaixo de 5 dias na loja, a quantidade necessária para chegar a 5 dias de cobertura. Valor = quantidade × custo de reposição (se o custo for zero ou inválido, usa o preço on-line; sem custo válido, o valor fica em branco).</li>
<li><b>Transferência sugerida:</b> quando uma loja está crítica (menos de 5 dias) e outra tem excesso (mais de 45 dias) do mesmo produto. Quantidade = o menor entre o necessário para a loja destino chegar a 5 dias e o excedente da origem acima de 30 dias.</li>
</ul>
</div>
</div>
</div>
<script>
(function () {
  var selLoja = document.getElementById('filtro-compra-loja');
  var selCategoria = document.getElementById('filtro-compra-categoria');
  var resumo = document.getElementById('compras-filtro-resumo');
  var tabela = document.getElementById('tabela-compras-completa');
  if (!selLoja || !selCategoria || !tabela) return;
  var linhas = tabela.querySelectorAll('tbody tr');
  function aplicarFiltroCompra() {
    var loja = selLoja.value;
    var categoria = selCategoria.value;
    var visiveis = 0;
    var soma = 0;
    for (var i = 0; i < linhas.length; i += 1) {
      var tr = linhas[i];
      var mostra = (!loja || tr.dataset.loja === loja)
        && (!categoria || tr.dataset.categoria === categoria);
      tr.style.display = mostra ? '' : 'none';
      if (mostra) {
        visiveis += 1;
        soma += Number(tr.dataset.valor) || 0;
      }
    }
    if (resumo) {
      resumo.innerHTML = visiveis + ' de ' + linhas.length + ' itens &middot; soma <b>R$ '
        + soma.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</b>';
    }
  }
  selLoja.addEventListener('change', aplicarFiltroCompra);
  selCategoria.addEventListener('change', aplicarFiltroCompra);
})();
for (const b of document.querySelectorAll('.tabs button')) {
  b.addEventListener('click', () => {
    for (const b2 of document.querySelectorAll('.tabs button')) b2.classList.toggle('ativa', b2 === b);
    for (const p of document.querySelectorAll('.painel')) p.classList.add('oculto');
    document.getElementById('painel-' + b.dataset.aba).classList.remove('oculto');
  });
}
</script>
</body>
</html>`;
}
// analise-compra-puro:fim

// ------------------------------------------- paginação (sem teto de 60 mil)
async function paginar(montar, teto = 500000) {
  const LOTE = 1000;
  const saida = [];
  let inicio = 0;

  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await montar().range(inicio, inicio + LOTE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    saida.push(...data);
    if (data.length < LOTE) break;
    inicio += LOTE;
    if (inicio >= teto) break;
  }

  return saida;
}

// -------------------------------------- publicação no repositório temporário
const REPO_TEMP = 'jmarysystems/temporario';
const URL_TEMP = 'https://www.jmarysystems.com.br/temporario';

function base64UTF8(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  const bloco = 8192;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

function carimboData() {
  const agora = new Date();
  const dois = (n) => String(n).padStart(2, '0');
  return `${agora.getFullYear()}${dois(agora.getMonth() + 1)}${dois(agora.getDate())}`
    + `-${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
}

async function obterTokenPublicacao() {
  const { data, error } = await sb.from('config_publicacao')
    .select('github_token').eq('id', 1).maybeSingle();

  if (!error && data && data.github_token) return data.github_token;
  throw new Error('Token de publicação não configurado.');
}

async function publicarTemporario(html, prefixo) {
  const token = await obterTokenPublicacao();
  const nome = `${prefixo}-${carimboData()}.html`;

  const resposta = await fetch(
    `https://api.github.com/repos/${REPO_TEMP}/contents/${nome}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: `Relatório ${nome}`,
        content: base64UTF8(html),
      }),
    });

  if (!resposta.ok) {
    const erro = await resposta.json().catch(() => ({}));
    throw new Error(erro.message || `GitHub ${resposta.status}`);
  }

  return `${URL_TEMP}/${nome}`;
}

async function esperarPublicacao(url) {
  const limite = Date.now() + 180000;

  while (Date.now() < limite) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const resposta = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
      if (resposta.ok) return true;
    } catch (erro) {
      // ainda compilando
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((ok) => { setTimeout(ok, 5000); });
  }

  return false;
}

// ------------------------------------------- coleta dos dados do fornecedor
async function coletarDadosFornecedor(fornecedor, meses, dizer) {
  dizer('Buscando produtos do fornecedor…');
  const vinculosForn = await paginar(() => sb.from('produto_por_fornecedor')
    .select('produto_id').eq('fornecedor_id', fornecedor.id));
  const ids = [...new Set(vinculosForn.map((v) => v.produto_id))];
  if (!ids.length) throw new Error('Este fornecedor não tem produtos ligados.');

  dizer(`Produtos do fornecedor: ${ids.length}. Buscando cadastro e estoque…`);
  const mapaProduto = new Map();
  const vinculos = [];
  for (let i = 0; i < ids.length; i += 500) {
    const lote = ids.slice(i, i + 500);
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await sb.from('produtos')
      .select('id, sku, descricao, unidade, arm_categorias(descricao)').in('id', lote);
    if (error) throw new Error(error.message);
    for (const p of data || []) {
      mapaProduto.set(p.id, {
        id: p.id, sku: p.sku, descricao: p.descricao, unidade: p.unidade,
        categoria: p.arm_categorias?.descricao || 'SEM CATEGORIA',
      });
    }
    // eslint-disable-next-line no-await-in-loop
    const est = await paginar(() => sb.from('produto_por_estabelecimento')
      .select('loja_id, produto_id, estoque, preco_online, custo_reposicao')
      .in('produto_id', lote));
    vinculos.push(...est);
  }

  dizer('Buscando vendas dos últimos 3 meses…');
  const porAno = {};
  for (const { ano, mes } of meses) {
    (porAno[ano] = porAno[ano] || []).push(mes);
  }
  const vendas = [];
  for (const [ano, listaMeses] of Object.entries(porAno)) {
    for (let i = 0; i < ids.length; i += 500) {
      const lote = ids.slice(i, i + 500);
      // eslint-disable-next-line no-await-in-loop
      const parte = await paginar(() => sb.from('produto_vendas_mensais')
        .select('loja_id, produto_id, quantidade, valor_venda')
        .eq('ano', Number(ano)).in('mes', listaMeses).in('produto_id', lote));
      vendas.push(...parte);
    }
  }

  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  const mapaLoja = new Map(lojas.map((l) => [l.id, l.nome]));

  return { vendas, vinculos, mapaLoja, mapaProduto };
}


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
  // Busca pelo produto (campos do topo): fornecedores ligados aos produtos
  // encontrados. null = busca de produto inativa; Map fornecedor_id ->
  // produtos encontrados daquele fornecedor.
  let produtosBuscaTopo = null;
  let buscaProdutoPendente = false;
  let buscaProdutoAviso = '';
  let buscaProdutoSeq = 0;
  let buscaProdutoTimer = null;
  let idsBuscaTopoAtual = null; // produtos encontrados p/ o fornecedor aberto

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
        <label class="campo"><span>SKU/EAN</span>
          <input type="search" id="busca-produto-codigo" placeholder="Ex.: 8901 ou 7896220900359" disabled></label>
        <label class="campo"><span>Descrição do Produto</span>
          <input type="search" id="busca-produto-descricao" placeholder="Ex.: ARROZ BRANCO ALTEZA" disabled></label>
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
          <button type="button" class="botao-pequeno" id="analise-compra" hidden>Análise de Compra</button>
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
  const campoProdutoCodigo = raiz.querySelector('#busca-produto-codigo');
  const campoProdutoDescricao = raiz.querySelector('#busca-produto-descricao');
  const alvoSugestoes = raiz.querySelector('#sugestoes');
  const alvoProdutos = raiz.querySelector('#produtos');
  const tituloFornecedor = raiz.querySelector('#titulo-fornecedor');
  const botaoAdicionar = raiz.querySelector('#adicionar');
  const botaoImportar = raiz.querySelector('#importar');
  const botaoExportarProdutos = raiz.querySelector('#exportar-produtos');
  const botaoAnaliseCompra = raiz.querySelector('#analise-compra');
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
      campoProdutoCodigo.disabled = false;
      campoProdutoDescricao.disabled = false;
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
    if (botaoAnaliseCompra) botaoAnaliseCompra.hidden = nome !== 'produtos' || !atual;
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

  // ------------------------------------------------------------ busca pelo produto
  // SKU/EAN e/ou Descrição do Produto no topo: acha os produtos no cadastro
  // e restringe a lista aos fornecedores ligados a eles (Produto por
  // Fornecedor). Descrição casa a frase inteira; EAN também procura nos
  // EANs secundários (produto_eans). A situação (ativo/inativo) vale aqui.
  const limparTermo = (v) => String(v || '').trim()
    .replace(/[%_,()\\]/g, ' ').replace(/\s+/g, ' ').trim();

  function termoBuscaProduto() {
    return {
      codigo: limparTermo(campoProdutoCodigo.value),
      descricao: limparTermo(campoProdutoDescricao.value),
    };
  }

  function buscaProdutoAtiva() {
    const { codigo, descricao } = termoBuscaProduto();
    return codigo.length >= 2 || descricao.length >= 3;
  }

  async function buscarProdutosTopo() {
    const seq = ++buscaProdutoSeq;
    const { codigo, descricao } = termoBuscaProduto();
    if (!buscaProdutoAtiva()) {
      produtosBuscaTopo = null;
      buscaProdutoPendente = false;
      buscaProdutoAviso = '';
      desenharSugestoes();
      return;
    }
    buscaProdutoPendente = true;
    buscaProdutoAviso = '';
    desenharSugestoes();
    try {
      const situacao = campoSituacao.value;
      const montarConsulta = (exato) => {
        let consulta = sb.from('produtos')
          .select('id, sku, ean, descricao, ativo')
          .order(descricao.length >= 3 ? 'descricao' : 'sku', { ascending: true })
          .limit(200);
        if (codigo.length >= 2) {
          consulta = exato
            ? consulta.or(`sku.eq.${codigo},ean.eq.${codigo}`)
            : consulta.or(`sku.ilike.%${codigo}%,ean.ilike.%${codigo}%`);
        }
        if (descricao.length >= 3) {
          consulta = consulta.ilike('descricao', `%${descricao}%`);
        }
        if (situacao === 'ativo') consulta = consulta.neq('ativo', false);
        if (situacao === 'inativo') consulta = consulta.eq('ativo', false);
        return consulta;
      };
      // SKU/EAN exato primeiro: "8901" não pode trazer todo EAN que
      // contém 8901. Sem exato, procura contendo (digitação parcial).
      let produtos = [];
      if (codigo.length >= 2) {
        const exatos = await montarConsulta(true);
        if (exatos.error) throw new Error(exatos.error.message);
        produtos = exatos.data || [];
      }
      if (!produtos.length) {
        const { data, error } = await montarConsulta(false);
        if (error) throw new Error(error.message);
        produtos = data || [];
      }

      // EAN secundário: produto cujo EAN principal é outro. Com SKU/EAN
      // exato já encontrado, só o EAN secundário exato entra.
      if (codigo.length >= 2 && !descricao) {
        let consultaEans = sb.from('produto_eans').select('produto_id, ean').limit(200);
        consultaEans = produtos.length
          ? consultaEans.eq('ean', codigo)
          : consultaEans.ilike('ean', `%${codigo}%`);
        const eans = await consultaEans;
        const idsExtras = [...new Set((eans.data || []).map((e) => e.produto_id))]
          .filter((id) => !produtos.some((p) => p.id === id));
        if (idsExtras.length) {
          let extras = sb.from('produtos')
            .select('id, sku, ean, descricao, ativo').in('id', idsExtras);
          if (situacao === 'ativo') extras = extras.neq('ativo', false);
          if (situacao === 'inativo') extras = extras.eq('ativo', false);
          const { data: dadosExtras } = await extras;
          produtos = produtos.concat(dadosExtras || []);
        }
      }

      // Descrição: começa com o termo primeiro, depois palavra inteira,
      // depois o resto — cada grupo em ordem alfabética.
      if (descricao.length >= 3) {
        const termo = descricao.toLowerCase();
        const grupo = (p) => {
          const d = String(p.descricao || '').toLowerCase();
          if (d.startsWith(termo)) return 0;
          if (` ${d} `.includes(` ${termo} `) || d.includes(` ${termo}`)) return 1;
          return 2;
        };
        produtos.sort((a, b) => grupo(a) - grupo(b)
          || String(a.descricao || '').localeCompare(String(b.descricao || '')));
      } else {
        produtos.sort((a, b) => String(a.sku || '').localeCompare(
          String(b.sku || ''), 'pt-BR', { numeric: true }));
      }

      const porFornecedor = new Map();
      const porId = new Map(produtos.map((p) => [p.id, p]));
      for (let i = 0; i < produtos.length; i += 200) {
        const lote = produtos.slice(i, i + 200).map((p) => p.id);
        // eslint-disable-next-line no-await-in-loop
        const vinculos = [];
        for (let deslocamento = 0; ; deslocamento += 1000) {
          // eslint-disable-next-line no-await-in-loop
          const { data: pagina, error: erroVinculos } = await sb
            .from('produto_por_fornecedor')
            .select('fornecedor_id, produto_id, codigo_produto_fornecedor')
            .in('produto_id', lote)
            .range(deslocamento, deslocamento + 999);
          if (erroVinculos) throw new Error(erroVinculos.message);
          vinculos.push(...(pagina || []));
          if (!pagina || pagina.length < 1000) break;
        }
        for (const v of vinculos) {
          if (!porFornecedor.has(v.fornecedor_id)) porFornecedor.set(v.fornecedor_id, []);
          const lista = porFornecedor.get(v.fornecedor_id);
          const produto = porId.get(v.produto_id);
          if (produto && !lista.some((p) => p.id === produto.id)) lista.push(produto);
        }
      }

      if (seq !== buscaProdutoSeq) return; // chegou busca mais nova
      produtosBuscaTopo = porFornecedor;
      buscaProdutoPendente = false;
      buscaProdutoAviso = produtos.length >= 200
        ? 'Muitos produtos com esse termo — refine a busca do produto.'
        : (!produtos.length
          ? 'Nenhum produto encontrado com esse SKU/EAN ou descrição.'
          : (!porFornecedor.size
            ? 'Produto encontrado, mas sem fornecedor ligado em Produto por Fornecedor.'
            : ''));
      desenharSugestoes();
    } catch (erro) {
      if (seq !== buscaProdutoSeq) return;
      produtosBuscaTopo = new Map();
      buscaProdutoPendente = false;
      buscaProdutoAviso = `Não foi possível pesquisar o produto: ${erro.message}`;
      desenharSugestoes();
    }
  }

  function agendarBuscaProduto() {
    clearTimeout(buscaProdutoTimer);
    buscaProdutoTimer = setTimeout(buscarProdutosTopo, 350);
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
      // Busca pelo produto: só fornecedores ligados ao produto encontrado.
      if (produtosBuscaTopo && !produtosBuscaTopo.has(f.id)) return false;
      return true;
    });
  }

  function desenharSugestoes() {
    if (!fornecedoresCarregados) return;
    encontrados = filtrar();
    contagem.textContent = encontrados.length === fornecedores.length
      ? `${fornecedores.length} fornecedor(es)`
      : `${encontrados.length} de ${fornecedores.length} fornecedor(es)`;

    if (buscaProdutoPendente) {
      alvoSugestoes.innerHTML = '<p class="sub">Pesquisando produto…</p>';
      return;
    }

    if (!encontrados.length) {
      alvoSugestoes.innerHTML = `<p class="sub">${esc(buscaProdutoAviso
        || 'Nenhum fornecedor encontrado com esse filtro.')}</p>`;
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

    const rotuloProdutosBusca = (f) => {
      const lista = produtosBuscaTopo?.get(f.id) || [];
      if (!lista.length) return '';
      const primeiro = lista[0];
      return `${primeiro.sku || ''} - ${primeiro.descricao || ''}`
        + (lista.length > 1 ? ` (+${lista.length - 1})` : '');
    };

    alvoSugestoes.innerHTML = `
      ${buscaProdutoAviso ? `<p class="sub">${esc(buscaProdutoAviso)}</p>` : ''}
      <div class="tabela-rolagem" style="max-height:230px">
        <table><thead><tr><th>Código</th><th>Fornecedor</th>
          ${produtosBuscaTopo ? '<th>Produto encontrado</th>' : ''}
          <th>Produtos</th><th></th></tr></thead>
        <tbody>
          ${encontrados.map((f) => `<tr>
            <td class="mono">${esc(f.cnpj_cpf || '—')}</td>
            <td>${esc(nomeFornecedor(f))}</td>
            ${produtosBuscaTopo ? `<td>${esc(rotuloProdutosBusca(f))}</td>` : ''}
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
    // Com a busca pelo produto ativa, a lista do fornecedor já abre
    // filtrada pelo produto pesquisado no topo.
    const termoTopo = fornecedor && produtosBuscaTopo ? termoBuscaProduto() : null;
    filtroCodigoProduto = termoTopo && termoTopo.codigo.length >= 2 ? termoTopo.codigo : '';
    filtroDescricaoProduto = termoTopo && termoTopo.descricao.length >= 3 ? termoTopo.descricao : '';
    idsBuscaTopoAtual = fornecedor && produtosBuscaTopo
      ? new Set((produtosBuscaTopo.get(fornecedor.id) || []).map((p) => p.id))
      : null;

    if (!fornecedor) {
      tituloFornecedor.textContent = 'Nenhum fornecedor selecionado';
      if (botaoAdicionar) botaoAdicionar.hidden = true;
      if (botaoImportar) botaoImportar.hidden = true;
      if (botaoExportarProdutos) botaoExportarProdutos.hidden = true;
      if (botaoAnaliseCompra) botaoAnaliseCompra.hidden = true;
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
    if (botaoAnaliseCompra) botaoAnaliseCompra.hidden = false;
    abasFornecedor.hidden = false;

    alvoProdutos.innerHTML = '<p class="carregando">Carregando produtos…</p>';
    conteudoTabela.innerHTML = '<p class="carregando">Carregando preço tabelado…</p>';

    // Com busca pelo produto, traz direto os vínculos dos produtos
    // encontrados (não depende dos primeiros 500 do fornecedor).
    let consultaProdutos = sb.from('produto_por_fornecedor')
      .select('id, codigo_produto_fornecedor, produtos!inner(id, sku, ean, descricao, unidade, ativo, '
        + 'categoria_id, subcategoria_id, familia_id, marca_id, '
        + 'arm_categorias(descricao), arm_marcas(descricao))')
      .eq('fornecedor_id', fornecedor.id)
      .order('id', { ascending: true })
      .limit(500);
    if (idsBuscaTopoAtual && idsBuscaTopoAtual.size) {
      consultaProdutos = consultaProdutos.in('produto_id', [...idsBuscaTopoAtual]);
    }

    const [produtos, tabela, total] = await Promise.all([
      consultaProdutos,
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
      const veioDaBuscaTopo = idsBuscaTopoAtual && idsBuscaTopoAtual.has(p.id)
        && filtroCodigoProduto === (termoBuscaProduto().codigo || '')
        && filtroDescricaoProduto === (termoBuscaProduto().descricao || '');
      if (buscaCodigo && !veioDaBuscaTopo) {
        const alvo = `${v.codigo_produto_fornecedor || ''} ${p.sku || ''} ${p.ean || ''}`.toLowerCase();
        if (!alvo.includes(buscaCodigo)) return false;
      }
      if (buscaDescricao && !veioDaBuscaTopo) {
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
        <label class="campo"><span>Código do produto (XML fornec., SKU ou EAN)</span>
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
        <thead><tr><th>CÓDIGO<br>DO XML<br>FORNEC.</th><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
          <th>Categoria</th><th>Marca</th><th>Editar</th><th></th></tr></thead>
        <tbody>
          ${filtrados.map((v) => {
            const p = v.produtos || {};
            return `<tr>
              <td class="mono">${esc(v.codigo_produto_fornecedor || '—')}</td>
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
        if (vinculo) editarProduto(vinculo.produtos, vinculo);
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
  async function editarProduto(produto, vinculo = null) {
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
            ${ui.campoTexto('Código Interno do XML Fornecedor', 'codigo_produto_fornecedor', vinculo?.codigo_produto_fornecedor || '')}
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
        // Código Interno do XML Fornecedor: fica no vínculo
        // produto_por_fornecedor (codigo_produto_fornecedor = cProd do XML).
        if (vinculo?.id) {
          await atualizar('produto_por_fornecedor', vinculo.id, {
            codigo_produto_fornecedor: dados.codigo_produto_fornecedor || null,
          });
        }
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
  // Análise de Compra: gera o relatório Análise de Estoque Por Fornecedor
  // (igual ao Alto Giro, só com os produtos deste fornecedor), publica no
  // temporário e abre em nova aba.
  async function gerarAnaliseCompra() {
    if (!atual || !botaoAnaliseCompra) return;
    const fornecedor = atual;
    botaoAnaliseCompra.disabled = true;
    const dizer = (texto) => { botaoAnaliseCompra.textContent = texto; };
    try {
      const meses = mesesReferencia();
      dizer('Buscando dados…');
      const dados = await coletarDadosFornecedor(fornecedor, meses, dizer);
      dizer('Calculando análise…');
      const analise = analisarFornecedor(dados, meses);
      const agora = new Date();
      const meta = {
        mesesLabel: rotuloMeses(meses),
        dataEstoque: agora.toLocaleDateString('pt-BR'),
        dataGeracao: agora.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
        tituloFornecedor: nomeFornecedor(fornecedor),
      };
      const html = montarHtmlAnaliseFornecedor(analise, meta);
      dizer('Publicando no GitHub (Temporário)…');
      const codigo = String(fornecedor.codigo_fornecedor || '').trim()
        .replace(/[^0-9A-Za-z-]+/g, '-');
      const link = await publicarTemporario(html,
        codigo ? `analise-estoque-fornecedor-${codigo}` : 'analise-estoque-fornecedor');
      dizer('Aguardando publicação…');
      await esperarPublicacao(link);
      ui.toast(`Relatório publicado: ${link}`);
      window.open(link, '_blank');
    } catch (erro) {
      console.error(erro);
      ui.toast(`Não foi possível gerar o relatório (${erro.message}).`, 'erro');
    } finally {
      botaoAnaliseCompra.disabled = false;
      botaoAnaliseCompra.textContent = 'Análise de Compra';
    }
  }

  botaoAnaliseCompra?.addEventListener('click', gerarAnaliseCompra);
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
      // Limpa caracteres que quebram o or() do PostgREST ou viram curinga
      // do ILIKE (%, _, virgula, parenteses), igual ao api.js.
      const t = termo.trim().replace(/[%_,()\\]/g, ' ').replace(/\s+/g, ' ').trim();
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
  for (const campo of [campoProdutoCodigo, campoProdutoDescricao]) {
    campo.addEventListener('input', agendarBuscaProduto);
  }
  campoSituacao.addEventListener('change', () => {
    desenharProdutos();
    if (buscaProdutoAtiva()) agendarBuscaProduto();
  });

  desenharSugestoes();
  carregarFornecedores();
}
