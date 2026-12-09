chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "registerCrawler") {
        const tabId = sender.tab.id;
        chrome.storage.local.set({ crawlerTabId: tabId }, () => {
            console.log("[NFSe Batch] Crawler registrado com ID:", tabId);
            sendResponse({ success: true, crawlerTabId: tabId });
        });
        return true; // Canal de mensagem aberto para resposta assíncrona
    }

    if (request.action === "downloadData") {
        // Gera o nome do arquivo (ZIP ou XML)
        const filename = request.filename;
        
        // Inicia o download forçando o "Salvar Como" (saveAs: true)
        chrome.downloads.download({
            url: request.url,
            filename: filename,
            saveAs: true 
        }, (downloadId) => {
            if (chrome.runtime.lastError) {
                console.error("[NFSe Batch] Erro no download:", chrome.runtime.lastError);
                sendResponse({ success: false });
            } else {
                sendResponse({ success: true });
            }
        });

        return true; // Mantém o canal de mensagem aberto para resposta assíncrona
    }
});

// Helper: Verifica se a URL pertence ao portal NFSe
function isNfseDownloadUrl(url) {
    if (!url) return false;
    return url.includes("nfse.gov.br") && (
        url.includes("/Download/") ||
        url.includes("/download/") ||
        url.includes("/NFSe/") ||
        url.includes("/DANFSe/") ||
        url.includes("/danfse/") ||
        url.includes("download") // Fallback amplo para cobrir variações
    );
}

// Helper: Notifica a aba do crawler com uma ação específica
function notifyCrawlerTab(action, extraData = {}) {
    chrome.storage.local.get(["crawlerTabId"], (result) => {
        const savedTabId = result.crawlerTabId;
        if (savedTabId) {
            chrome.tabs.sendMessage(savedTabId, { 
                action: action, 
                ...extraData
            }).catch(() => {
                console.log("[NFSe Batch] Crawler inativo ou aba fechada.");
            });
        }
    });
}

// Monitora quando um download é CRIADO para notificar imediatamente o crawler
chrome.downloads.onCreated.addListener((downloadItem) => {
    if (isNfseDownloadUrl(downloadItem.url)) {
        console.log("[NFSe Batch] Download INICIADO detectado:", downloadItem.url);
        notifyCrawlerTab("downloadStarted", { 
            downloadId: downloadItem.id,
            url: downloadItem.url
        });
    }
});

// Monitora a conclusão de downloads para notificar a aba principal do crawler
chrome.downloads.onChanged.addListener((delta) => {
    if (delta.state && delta.state.current === "complete") {
        // Busca os metadados do download para validar se pertence ao Portal da NFSe
        chrome.downloads.search({ id: delta.id }, (items) => {
            if (items && items[0]) {
                const item = items[0];
                if (isNfseDownloadUrl(item.url)) {
                    console.log("[NFSe Batch] Download CONCLUÍDO detectado:", item.url);
                    notifyCrawlerTab("downloadCompleted", { 
                        downloadId: delta.id 
                    });
                }
            }
        });
    }
});