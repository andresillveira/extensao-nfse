# Contexto Técnico - Extensão Baixador de NFS-e em Lote

Este documento fornece uma visão técnica abrangente sobre a extensão **Baixador de NFS-e em Lote**, desenvolvida para o Google Chrome. O objetivo principal da extensão é automatizar a extração e o download de Notas Fiscais de Serviço eletrônicas (NFS-e), no formato XML e PDF, a partir do Portal Nacional do Contribuinte, além de gerar relatórios consolidados em PDF.

---

## 1. Tecnologias Utilizadas

A extensão é construída sobre tecnologias web nativas e bibliotecas JavaScript robustas executadas diretamente no cliente:

1. **Manifest V3 (Chrome Extension API):** Estrutura moderna para extensões do Google Chrome, utilizando Service Workers para execução em segundo plano.
2. **IndexedDB:** Banco de dados relacional integrado ao navegador para armazenamento de metadados antes da geração do relatório final.
3. **chrome.storage.local:** Storage persistente usado pelo Service Worker para manter dados de estado (como o ID da aba do crawler) mesmo após suspensão por ociosidade.
4. **JSZip:** Biblioteca utilizada para agrupar e compactar o relatório consolidado em um pacote `.zip`.
5. **jsPDF & jsPDF-AutoTable:** Ferramentas para geração do relatório consolidado em PDF. A extensão tabula, formata e calcula somas totais e por situação fiscal de forma 100% dinâmica.

---

## 2. Estrutura de Arquivos

* **`manifest.json`:** Define as configurações da extensão, permissões solicitadas (`downloads`, `activeTab`, `storage`), scripts executados no contexto da página (`content.js` e bibliotecas) e o Service Worker (`background.js`).
* **`background.js`:** Service Worker que escuta eventos do navegador. Rastreia downloads de notas através do monitoramento global de downloads concluídos e salva o estado no storage local.
* **`content.js`:** Script injetado nas páginas do Portal Nacional da NFSe (`https://www.nfse.gov.br/EmissorNacional/*`). Contém a lógica de raspagem da tabela HTML, controle do fluxo do crawler (paginação), injeção do botão e modal de opções na UI, e gestão do diálogo interativo de CAPTCHA.
* **`style.css`:** Define os estilos visuais premium da extensão, como animações de loading, botões temáticos no estilo Bootstrap/Excel e o painel flutuante de controle de CAPTCHA.

---

## 3. Lógica Interna e Fluxo de Execução

O crawler opera em um loop de controle assíncrono baseado na tabela visível do portal:

```
[Iniciar Processo] -> [Registrar Crawler no chrome.storage.local]
       |
       v
[Percorrer linhas da tabela] -> {Opções selecionadas?}
       |
       +---> [Apenas Relatório PDF] -> [Extrair dados da tela] -> [Salvar no IndexedDB] -> {Mais páginas?} -> [Fim: Baixar Relatório PDF]
       |
       +---> [XML ou PDF] -> [Exibir widget flutuante] -> [Simular clique no link real do DOM]
                                 |
                                 v
                            [Abre modal CAPTCHA do portal] -> [Usuário resolve CAPTCHA] -> [Inicia download]
                                 |
                                 v
                            [background.js intercepta fim do download] -> [Busca crawler no storage] -> [Fecha widget] -> [Avança nota]
```

### 3.1. Tratamento de CAPTCHA (Human-in-the-Loop) com Auto-Avanço (v3.0)
Devido à implementação recente de CAPTCHA individual para download de XML/PDF no Portal Nacional, o download é feito obrigatoriamente através do próprio navegador (nota a nota):
1. **Widget Flutuante Não-Bloqueante:** Um painel de controle é injetado no canto inferior direito (`bottom: 25px; right: 25px;`). Ele utiliza a propriedade CSS `pointer-events: none`, permitindo que toda a tela de fundo (onde o portal renderiza o CAPTCHA) continue clicável e funcional para digitação.
2. **Simulação de Clique e Cookies:** O widget executa automaticamente um clique no link original do DOM (`targetLink.click()`) após 300ms de carregar o painel. Isso faz com que o portal abra o seu modal de CAPTCHA nativo na página.
3. **Auto-Avanço Multi-Camada (v3.0):** A extensão utiliza 4 camadas de detecção redundantes para identificar automaticamente quando um download foi concluído e avançar para a próxima nota sem intervenção manual:
   - **Camada 1 - `chrome.downloads.onChanged` + `onCreated`:** O `background.js` monitora criação e conclusão de downloads do portal. Ao detectar um download iniciado, envia `downloadStarted`; ao concluir, envia `downloadCompleted`. O filtro de URL (`isNfseDownloadUrl`) cobre múltiplas variações de endpoints do portal.
   - **Camada 2 - MutationObserver no DOM:** Observa remoção ou ocultação do modal Bootstrap do portal (`.modal-backdrop`, `.modal.show`). Quando o modal do CAPTCHA fecha, significa que o CAPTCHA foi resolvido e o download iniciou.
   - **Camada 3 - Interceptação de `fetch`/`XMLHttpRequest`:** Monkey-patch temporário durante o CAPTCHA para detectar respostas HTTP com `content-disposition: attachment` ou `content-type` de arquivo (XML, PDF, octet-stream).
   - **Camada 4 - Contagem Regressiva Visual:** Ao detectar download por qualquer camada, o widget mostra uma contagem regressiva de 4 segundos ("Avançando automaticamente em 4s...") com barra de progresso animada. O usuário pode pausar o auto-avanço se necessário.
4. **Persistência do Estado (Manifest V3):** O Service Worker pode ser encerrado a qualquer momento. O ID da aba do crawler é persistido em `chrome.storage.local` para recuperação.
5. **Limpeza de Modais Órfãos:** Após cada auto-avanço, a extensão remove backdrops e modais Bootstrap do portal que ficaram na tela, restaurando a navegação.
6. **Controle de Erro do CAPTCHA:** Se o usuário errar o CAPTCHA, o download não se inicia. A extensão permanece pausada. O botão **"Tentar Novamente (Abrir CAPTCHA)"** na extensão permite que o usuário dispare o clique novamente caso precise reabrir o modal do portal.

### 3.2. Raspagem Local de Dados para Relatório (Zero CAPTCHAs)
Se o usuário desmarcar o download dos arquivos (XML/PDF) e selecionar apenas a geração de **"Relatório PDF"**:
* A extensão ignora totalmente os fluxos de rede e downloads.
* Ela executa a extração dos dados (valores, data, tomador, situação) diretamente analisando o DOM da tabela da página.
* Avança de forma 100% automatizada e veloz por todas as páginas da busca.
* Gera o PDF com layout formatado, agrupamento por situação fiscal e cálculo de somas globais ao final sem pedir nenhum CAPTCHA.

---

## 4. Como Instalar no Google Chrome

1. Abra o Google Chrome e acesse a página de extensões através do endereço: `chrome://extensions/`.
2. Ative a chave **Modo do desenvolvedor** localizada no canto superior direito.
3. Clique no botão **Carregar sem compactação** (canto superior esquerdo) e selecione a pasta local do projeto (`d:\Extensao_NFSe_v3.0`).
4. A extensão estará instalada e pronta para rodar no Portal Nacional da NFSe.
