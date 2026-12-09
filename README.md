# Baixador de NFS-e em Lote

Extensão para Google Chrome (Manifest V3) que automatiza o download em lote de arquivos **XML**, **DANFS-e (PDF)** e a geração de **Relatório Consolidado em PDF** no [Portal Nacional da NFS-e (Emissor Nacional)](https://www.nfse.gov.br/EmissorNacional/).

## Funcionalidades

- **Notas Emitidas e Notas Recebidas:** injeta o botão **Baixar em Lote** diretamente na barra de comandos do Emissor Nacional (`#pnlComandos`), compatível com a atualização v1.8.0.0 do portal.
- **Download Seletivo:** escolha antes de iniciar se deseja baixar XML, PDF (DANFS-e) e/ou gerar apenas o Relatório Consolidado em PDF.
- **Fluxo assistido de CAPTCHA com Auto-Avanço:** exibe um painel flutuante não-bloqueante que acompanha o download via API `chrome.downloads` e avança automaticamente para a próxima nota após a conclusão.
- **Paginação Automática:** percorre todas as páginas da consulta e consolida os dados em IndexedDB.
- **Relatório Consolidado em PDF:** gera um resumo tabular com data de emissão, competência, tomador/prestador, situação fiscal, subtotais por situação e valor total geral (sem exigir CAPTCHA quando selecionado isoladamente).

## Instalação no Google Chrome

1. Clone ou baixe este repositório em uma pasta local:
   ```bash
   git clone https://github.com/andresillveira/extensao-nfse.git
   ```
2. Abra o Google Chrome e acesse `chrome://extensions/`.
3. Ative o **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** e selecione a pasta do projeto.
5. Acesse o **Emissor Nacional de NFS-e** nas abas **Notas Emitidas** ou **Notas Recebidas** — o botão verde **Baixar em Lote** aparecerá na barra de comandos superior.

## Estrutura do Projeto

- `manifest.json` — Configuração Manifest V3, permissões e injeção de scripts.
- `content.js` — Injeção da UI, leitura da tabela do portal, controle de paginação, fluxo de CAPTCHA e geração do relatório PDF.
- `background.js` — Service Worker que monitora a criação e conclusão dos downloads pelo navegador.
- `style.css` — Estilos do botão, modal de opções e painel flutuante de controle.
- `jspdf.min.js` / `jspdf.plugin.autotable.min.js` — Bibliotecas usadas na geração do relatório em PDF.
- `CONTEXT.md` — Documentação técnica detalhada da arquitetura interna.
