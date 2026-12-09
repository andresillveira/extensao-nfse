// content.js - Versão 3.0 (Crawler + Auto-Avanço após Download Detectado)

const STORAGE_KEY = "nfse_batch_data";

// Flag global para evitar múltiplas execuções na mesma página (via setInterval)
let jaProcessandoPagina = false;

// Estado global para lidar com pausa do CAPTCHA
let resolverPausaCaptcha = null;

// Flag para indicar que um download foi iniciado (usado pelas camadas de detecção)
let downloadIniciadoDetectado = false;

// Timer de auto-avanço (para poder cancelar)
let autoAdvanceTimer = null;
let autoAdvanceCountdown = null;

// Constante: tempo de contagem regressiva em segundos antes de auto-avançar
const AUTO_ADVANCE_DELAY_SECONDS = 1;

// Escuta eventos do background.js
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "downloadCompleted") {
        console.log("[NFSe Batch] Download CONCLUÍDO recebido do background.js");
        downloadIniciadoDetectado = true;
        
        // Limpa modais órfãos do portal Bootstrap
        limparModaisPortal();
        
        // ÚNICA fonte confiável: inicia auto-avanço com countdown
        iniciarAutoAvanco("Download concluído com sucesso!");
    }

    if (request.action === "downloadStarted") {
        console.log("[NFSe Batch] Download INICIADO recebido do background.js, URL:", request.url);
        downloadIniciadoDetectado = true;
        // Apenas feedback visual — NÃO dispara auto-avanço (download ainda não concluiu)
        atualizarWidgetDownloadIniciado("Download em andamento... aguardando conclusão.");
    }
});

// =============================
// CAMADA 2: MutationObserver para detectar fechamento do modal do portal
// =============================
let portalModalObserver = null;

function iniciarObservadorModalPortal() {
    // Se já existe um observer ativo, desconecta
    if (portalModalObserver) {
        portalModalObserver.disconnect();
        portalModalObserver = null;
    }

    // Detecta quando modais Bootstrap do portal são removidos ou ocultados
    portalModalObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            // Verifica nós removidos (modal sendo removido do DOM)
            for (const removedNode of mutation.removedNodes) {
                if (removedNode.nodeType === Node.ELEMENT_NODE) {
                    if (removedNode.classList && (
                        removedNode.classList.contains('modal-backdrop') ||
                        removedNode.classList.contains('modal')
                    )) {
                        console.log("[NFSe Batch] Modal do portal REMOVIDO do DOM detectado via MutationObserver");
                        onDownloadDetectadoPorObservador();
                        return;
                    }
                }
            }

            // Verifica mudanças de atributos (modal sendo ocultado via display:none ou remoção de classe .show)
            if (mutation.type === 'attributes' && mutation.target.nodeType === Node.ELEMENT_NODE) {
                const target = mutation.target;
                // Ignora nosso próprio overlay
                if (target.id === 'captcha-modal-overlay') continue;

                if (target.classList && target.classList.contains('modal') && !target.classList.contains('show') && !target.classList.contains('in')) {
                    const style = window.getComputedStyle(target);
                    if (style.display === 'none' || style.visibility === 'hidden') {
                        console.log("[NFSe Batch] Modal do portal OCULTADO detectado via MutationObserver");
                        onDownloadDetectadoPorObservador();
                        return;
                    }
                }
            }
        }
    });

    portalModalObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
    });

    console.log("[NFSe Batch] MutationObserver do modal do portal ATIVADO");
}

function pararObservadorModalPortal() {
    if (portalModalObserver) {
        portalModalObserver.disconnect();
        portalModalObserver = null;
        console.log("[NFSe Batch] MutationObserver do modal do portal DESATIVADO");
    }
}

function onDownloadDetectadoPorObservador() {
    // Só age se estamos aguardando um CAPTCHA (resolverPausaCaptcha está ativo)
    if (!resolverPausaCaptcha) return;
    
    // Apenas feedback visual — NÃO dispara auto-avanço
    // (o modal pode fechar por outros motivos, como erro de CAPTCHA)
    console.log("[NFSe Batch] Modal do portal fechado detectado via MutationObserver (apenas visual)");
    atualizarWidgetDownloadIniciado("Modal do portal fechado — aguardando confirmação do download...");
}

// =============================
// CAMADA 3: Interceptação de Network Requests
// =============================
let originalFetch = null;
let originalXhrOpen = null;

function iniciarInterceptacaoNetwork() {
    // Intercepta fetch
    if (!originalFetch) {
        originalFetch = window.fetch;
        window.fetch = async function (...args) {
            const response = await originalFetch.apply(this, args);
            try {
                const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
                if (url.includes('nfse.gov.br') && (
                    url.toLowerCase().includes('download') ||
                    url.toLowerCase().includes('nfse') ||
                    url.toLowerCase().includes('danfse')
                )) {
                    const contentDisposition = response.headers.get('content-disposition');
                    const contentType = response.headers.get('content-type');
                    if (contentDisposition && contentDisposition.includes('attachment') ||
                        contentType && (contentType.includes('xml') || contentType.includes('pdf') || contentType.includes('octet-stream'))) {
                        console.log("[NFSe Batch] Download detectado via fetch interceptado:", url);
                        downloadIniciadoDetectado = true;
                        // Apenas feedback visual — NÃO dispara auto-avanço
                        atualizarWidgetDownloadIniciado("Requisição de download detectada... aguardando conclusão.");
                    }
                }
            } catch (e) {
                // Não interfere com o fetch original em caso de erro
            }
            return response;
        };
    }

    // Intercepta XMLHttpRequest
    if (!originalXhrOpen) {
        originalXhrOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            this._nfseUrl = url;
            this.addEventListener('load', function () {
                try {
                    if (this._nfseUrl && typeof this._nfseUrl === 'string' &&
                        this._nfseUrl.includes('nfse.gov.br') && (
                            this._nfseUrl.toLowerCase().includes('download') ||
                            this._nfseUrl.toLowerCase().includes('nfse') ||
                            this._nfseUrl.toLowerCase().includes('danfse')
                        )) {
                        const contentDisposition = this.getResponseHeader('content-disposition');
                        const contentType = this.getResponseHeader('content-type');
                        if (contentDisposition && contentDisposition.includes('attachment') ||
                            contentType && (contentType.includes('xml') || contentType.includes('pdf') || contentType.includes('octet-stream'))) {
                            console.log("[NFSe Batch] Download detectado via XHR interceptado:", this._nfseUrl);
                            downloadIniciadoDetectado = true;
                            // Apenas feedback visual — NÃO dispara auto-avanço
                            atualizarWidgetDownloadIniciado("Requisição de download detectada... aguardando conclusão.");
                        }
                    }
                } catch (e) {
                    // Não interfere com o XHR original em caso de erro
                }
            });
            return originalXhrOpen.apply(this, [method, url, ...rest]);
        };
    }

    console.log("[NFSe Batch] Interceptação de network ATIVADA");
}

function pararInterceptacaoNetwork() {
    if (originalFetch) {
        window.fetch = originalFetch;
        originalFetch = null;
    }
    if (originalXhrOpen) {
        XMLHttpRequest.prototype.open = originalXhrOpen;
        originalXhrOpen = null;
    }
    console.log("[NFSe Batch] Interceptação de network DESATIVADA");
}

// =============================
// FEEDBACK VISUAL DE DOWNLOAD EM ANDAMENTO (SEM AUTO-AVANÇO)
// =============================

function atualizarWidgetDownloadIniciado(mensagem) {
    // Apenas atualiza o visual do widget para indicar que algo foi detectado
    // NÃO dispara auto-avanço — isso só acontece com downloadCompleted
    const body = document.querySelector('#captcha-modal-overlay .captcha-modal-body');
    if (body) {
        // Só adiciona o aviso se ainda não foi adicionado
        if (!document.getElementById('captcha-download-progress-info')) {
            const infoDiv = document.createElement('div');
            infoDiv.id = 'captcha-download-progress-info';
            infoDiv.className = 'captcha-download-started';
            infoDiv.style.borderLeftColor = '#fd7e14'; // Laranja para "em andamento"
            infoDiv.style.backgroundColor = '#fff3cd';
            infoDiv.style.color = '#856404';
            infoDiv.innerHTML = `
                <svg class="download-check-icon" style="fill:#fd7e14" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 15h2v2h-2zm0-8h2v6h-2z"/></svg>
                <span>${mensagem}</span>
            `;
            body.appendChild(infoDiv);
        } else {
            // Atualiza a mensagem se já existe
            const span = document.querySelector('#captcha-download-progress-info span');
            if (span) span.textContent = mensagem;
        }
    }
}

// =============================
// SISTEMA DE AUTO-AVANÇO COM COUNTDOWN
// =============================

function iniciarAutoAvanco(motivo) {
    // Se já está em countdown, não reinicia
    if (autoAdvanceTimer) return;
    
    // Se não tem um resolver ativo, não faz nada
    if (!resolverPausaCaptcha) return;

    console.log(`[NFSe Batch] Auto-avanço iniciado. Motivo: ${motivo}`);

    // Atualiza o widget visual
    atualizarWidgetParaAutoAvanco(motivo);

    let secondsLeft = AUTO_ADVANCE_DELAY_SECONDS;

    // Atualiza o countdown a cada segundo
    autoAdvanceCountdown = setInterval(() => {
        secondsLeft--;
        const countdownEl = document.getElementById('captcha-countdown-text');
        if (countdownEl) {
            countdownEl.textContent = `Avançando automaticamente em ${secondsLeft}s...`;
        }
        
        // Atualiza a barra de progresso
        const barFill = document.getElementById('captcha-advance-bar-fill');
        if (barFill) {
            const percentLeft = (secondsLeft / AUTO_ADVANCE_DELAY_SECONDS) * 100;
            barFill.style.width = `${percentLeft}%`;
        }
    }, 1000);

    // Timer principal de auto-avanço
    autoAdvanceTimer = setTimeout(() => {
        console.log("[NFSe Batch] Auto-avanço EXECUTADO");
        limparAutoAvanco();
        
        // Limpa modais órfãos do portal Bootstrap
        limparModaisPortal();

        // Remove o overlay do CAPTCHA
        const overlay = document.getElementById('captcha-modal-overlay');
        if (overlay) overlay.remove();

        // Resolve a Promise para avançar para próxima nota
        if (resolverPausaCaptcha) {
            resolverPausaCaptcha({ status: "completed" });
            resolverPausaCaptcha = null;
        }
    }, AUTO_ADVANCE_DELAY_SECONDS * 1000);
}

function cancelarAutoAvanco() {
    console.log("[NFSe Batch] Auto-avanço CANCELADO pelo usuário");
    limparAutoAvanco();

    // Restaura o widget para o estado normal de espera
    restaurarWidgetParaEspera();
}

function limparAutoAvanco() {
    if (autoAdvanceTimer) {
        clearTimeout(autoAdvanceTimer);
        autoAdvanceTimer = null;
    }
    if (autoAdvanceCountdown) {
        clearInterval(autoAdvanceCountdown);
        autoAdvanceCountdown = null;
    }
}

function atualizarWidgetParaAutoAvanco(motivo) {
    // Muda o header para verde (sucesso)
    const header = document.querySelector('#captcha-modal-overlay .captcha-modal-header');
    if (header) {
        header.classList.add('captcha-success-state');
        header.innerHTML = `
            <svg style="width:24px;height:24px;fill:currentColor" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
            <h3>Download Detectado!</h3>
        `;
    }

    // Atualiza o body
    const body = document.querySelector('#captcha-modal-overlay .captcha-modal-body');
    if (body) {
        body.innerHTML = `
            <div class="captcha-download-started">
                <svg class="download-check-icon" viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                <span>${motivo}</span>
            </div>
            <div class="captcha-auto-advance-bar">
                <div class="captcha-auto-advance-bar-fill" id="captcha-advance-bar-fill" style="transition-duration: ${AUTO_ADVANCE_DELAY_SECONDS}s;"></div>
            </div>
            <div class="captcha-countdown-text" id="captcha-countdown-text">
                Avançando automaticamente em ${AUTO_ADVANCE_DELAY_SECONDS}s...
            </div>
        `;

        // Inicia a animação da barra (precisa de um frame para o CSS transicionar)
        requestAnimationFrame(() => {
            const barFill = document.getElementById('captcha-advance-bar-fill');
            if (barFill) {
                barFill.style.width = '0%';
            }
        });
    }

    // Atualiza o footer
    const footer = document.querySelector('#captcha-modal-overlay .captcha-modal-footer');
    if (footer) {
        footer.innerHTML = `
            <button class="btn-captcha-cancel-countdown" id="btn-cancel-auto-advance">Pausar auto-avanço</button>
        `;
        document.getElementById('btn-cancel-auto-advance').addEventListener('click', () => {
            cancelarAutoAvanco();
        });
    }
}

function restaurarWidgetParaEspera() {
    // Restaura o header para laranja (atenção)
    const header = document.querySelector('#captcha-modal-overlay .captcha-modal-header');
    if (header) {
        header.classList.remove('captcha-success-state');
        header.innerHTML = `
            <svg style="width:24px;height:24px;fill:currentColor" viewBox="0 0 24 24"><path d="M12,2L1,21H23L12,2M12,6L19.8,20H4.2L12,6M11,16H13V18H11V16M11,10H13V14H11V10Z" /></svg>
            <h3>Download detectado — aguardando</h3>
        `;
    }

    // Restaura o body com informação de que o download já foi detectado
    const body = document.querySelector('#captcha-modal-overlay .captcha-modal-body');
    if (body) {
        body.innerHTML = `
            <div class="captcha-download-started">
                <svg class="download-check-icon" viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                <span>Download foi detectado, mas o auto-avanço foi pausado.</span>
            </div>
            <p>Clique em "Avançar Agora" para seguir para a próxima nota, ou "Pular" se desejar ignorar.</p>
        `;
    }

    // Restaura o footer com botões de ação
    const footer = document.querySelector('#captcha-modal-overlay .captcha-modal-footer');
    if (footer) {
        footer.innerHTML = `
            <button class="btn-captcha-danger" id="btn-captcha-cancel-restore">Cancelar Lote</button>
            <button class="btn-captcha-secondary" id="btn-captcha-skip-restore">Pular esta nota</button>
            <button class="btn-captcha-success" id="btn-captcha-advance-now">Avançar Agora ✓</button>
        `;

        document.getElementById('btn-captcha-cancel-restore').addEventListener('click', () => {
            const overlay = document.getElementById('captcha-modal-overlay');
            if (overlay) overlay.remove();
            limparModaisPortal();
            if (resolverPausaCaptcha) {
                resolverPausaCaptcha({ status: "cancel" });
                resolverPausaCaptcha = null;
            }
        });

        document.getElementById('btn-captcha-skip-restore').addEventListener('click', () => {
            const overlay = document.getElementById('captcha-modal-overlay');
            if (overlay) overlay.remove();
            limparModaisPortal();
            if (resolverPausaCaptcha) {
                resolverPausaCaptcha({ status: "skip" });
                resolverPausaCaptcha = null;
            }
        });

        document.getElementById('btn-captcha-advance-now').addEventListener('click', () => {
            const overlay = document.getElementById('captcha-modal-overlay');
            if (overlay) overlay.remove();
            limparModaisPortal();
            if (resolverPausaCaptcha) {
                resolverPausaCaptcha({ status: "completed" });
                resolverPausaCaptcha = null;
            }
        });
    }
}

// =============================
// LIMPEZA DE MODAIS DO PORTAL
// =============================

function limparModaisPortal() {
    // Remove backdrops do Bootstrap
    document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
    
    // Fecha modais abertos do portal (suporta Bootstrap 3 .in e Bootstrap 4/5 .show)
    document.querySelectorAll('.modal.show, .modal.in').forEach(modal => {
        if (modal.id !== 'captcha-modal-overlay' && modal.id !== 'nfe-modal-overlay') {
            modal.classList.remove('show', 'in');
            modal.style.display = 'none';
            // Tenta usar a API jQuery/Bootstrap se disponível
            try {
                if (window.jQuery && window.jQuery(modal).modal) {
                    window.jQuery(modal).modal('hide');
                }
            } catch (e) { /* Ignora */ }
        }
    });

    // Remove overflow:hidden do body (que o Bootstrap adiciona)
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
}

// =============================
// DIÁLOGO CAPTCHA (MODIFICADO COM AUTO-AVANÇO)
// =============================

function mostrarDialogoCaptcha(targetLink, filename, situacao, rowInfo, isXml) {
    return new Promise((resolve) => {
        resolverPausaCaptcha = resolve;
        downloadIniciadoDetectado = false;
        limparAutoAvanco();

        // Ativa as camadas de detecção
        iniciarObservadorModalPortal();
        iniciarInterceptacaoNetwork();

        // Remove overlay anterior se existir
        const overlayExistente = document.getElementById('captcha-modal-overlay');
        if (overlayExistente) overlayExistente.remove();

        const overlay = document.createElement('div');
        overlay.id = 'captcha-modal-overlay';
        overlay.className = 'captcha-modal-overlay';

        const content = document.createElement('div');
        content.className = 'captcha-modal-content';

        const downloadUrl = targetLink ? targetLink.href : "";
        const tipoDoc = isXml ? "XML" : "PDF (DANFSE)";
        const detailsHtml = `
            <p><span class="captcha-info-title">Tipo:</span> ${tipoDoc}</p>
            <p><span class="captcha-info-title">Arquivo:</span> ${filename}</p>
            <p><span class="captcha-info-title">Data:</span> ${rowInfo[0] || '-'}</p>
            <p><span class="captcha-info-title">Tomador/Prestador:</span> ${rowInfo[1] || '-'}</p>
            <p><span class="captcha-info-title">Valor:</span> ${rowInfo[2] || '-'}</p>
        `;

        content.innerHTML = `
            <div class="captcha-modal-header">
                <svg style="width:24px;height:24px;fill:currentColor" viewBox="0 0 24 24"><path d="M12,2L1,21H23L12,2M12,6L19.8,20H4.2L12,6M11,16H13V18H11V16M11,10H13V14H11V10Z" /></svg>
                <h3>Atenção: Resolva o CAPTCHA</h3>
            </div>
            <div class="captcha-modal-body">
                <p>O Portal da NFSe abriu a validação humana automaticamente na página. Resolva-o para baixar a nota.</p>
                <p style="font-size:12px; color:#28a745; font-weight:600; margin-top:8px;">✓ Auto-avanço ativado — a extensão avançará automaticamente após o download.</p>
                
                <div class="captcha-info-box">
                    ${detailsHtml}
                </div>
            </div>
            <div class="captcha-modal-footer">
                <button class="btn-captcha-danger" id="btn-captcha-cancel">Cancelar Lote</button>
                <button class="btn-captcha-secondary" id="btn-captcha-skip">Pular esta nota</button>
                <button class="btn-captcha-primary" id="btn-captcha-open">Tentar Novamente (Abrir CAPTCHA)</button>
            </div>
        `;

        overlay.appendChild(content);
        document.body.appendChild(overlay);

        // Cleanup function que desativa as camadas de detecção
        const cleanup = () => {
            pararObservadorModalPortal();
            pararInterceptacaoNetwork();
            limparAutoAvanco();
            downloadIniciadoDetectado = false;
        };

        document.getElementById('btn-captcha-cancel').addEventListener('click', () => {
            cleanup();
            overlay.remove();
            limparModaisPortal();
            resolverPausaCaptcha = null;
            resolve({ status: "cancel" });
        });

        document.getElementById('btn-captcha-skip').addEventListener('click', () => {
            cleanup();
            overlay.remove();
            limparModaisPortal();
            resolverPausaCaptcha = null;
            resolve({ status: "skip" });
        });

        const btnOpen = document.getElementById('btn-captcha-open');
        const triggerClick = () => {
            if (targetLink) {
                targetLink.click();
            }
        };

        btnOpen.addEventListener('click', triggerClick);

        // Wrapping original resolve to ensure cleanup is always called
        const originalResolve = resolve;
        resolverPausaCaptcha = (result) => {
            cleanup();
            originalResolve(result);
        };

        // DISPARA AUTOMATICAMENTE ao carregar o diálogo para abrir a validação do portal!
        setTimeout(triggerClick, 300);
    });
}

// Função para iniciar ou retomar o processo
function init() {
    // Se já estiver rodando nesta carga de página/script, aborta
    if (jaProcessandoPagina) return;

    // 1. Verifica se estamos no meio de um processo automático
    const state = getStorageState();

    if (state && state.active) {
        jaProcessandoPagina = true; // Marca como processando
        console.log("Retomando processo de download na página atual...");

        // Adiciona um pequeno delay para garantir que a tabela carregou
        setTimeout(() => {
            processarDownloads(true);
        }, 1500);

        // Injeta um aviso visual discreto
        mostrarStatusFlutuante(`Processando página ${obterPaginaAtual()}... Aguarde.`);
    } else {
        // 2. Se não estiver ativo, injeta o botão normalmente
        injetarBotao();
    }
}

// Injeta o botão na interface
function injetarBotao() {
    if (document.getElementById('btn-baixar-xmls')) return;

    // 1. Novo layout do Emissor Nacional (v1.8+): barra de comandos #pnlComandos
    const navComandos = document.querySelector('#pnlComandos ul.nav.navbar-nav');
    if (navComandos) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.id = 'btn-baixar-xmls';
        btn.type = 'button';
        btn.className = 'btn btn-lg btn-baixar-lote';
        btn.innerHTML = '<div class="loader-spinner"></div> <span id="btn-text">Baixar em Lote</span>';

        btn.style.marginLeft = "6px";
        btn.style.verticalAlign = "middle";
        btn.style.display = "inline-flex";
        btn.style.alignItems = "center";
        btn.style.lineHeight = "25px";
        btn.style.backgroundColor = "#28a745";
        btn.style.color = "#fff";
        btn.style.border = "none";
        btn.style.borderRadius = "4px";
        btn.style.cursor = "pointer";
        btn.style.fontWeight = "bold";

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            createOptionsModal();
        });

        li.appendChild(btn);
        navComandos.appendChild(li);
        return;
    }

    // 2. Fallback para layout anterior: procura botão de filtro FORA de modais ocultos
    const candidatos = document.querySelectorAll('button[type="submit"], button.btn-primary, .fa-filter');
    let filterButton = null;
    for (const el of candidatos) {
        const candidateBtn = el.closest('button');
        if (candidateBtn && !candidateBtn.closest('.modal')) {
            filterButton = candidateBtn;
            break;
        }
    }

    if (filterButton && filterButton.parentNode) {
        const btn = document.createElement('button');
        btn.id = 'btn-baixar-xmls';
        btn.type = 'button';
        btn.className = 'btn-baixar-lote';
        btn.innerHTML = '<div class="loader-spinner"></div> <span id="btn-text">Baixar em Lote</span>';

        btn.style.marginLeft = "10px";
        btn.style.verticalAlign = "middle";
        btn.style.display = "inline-flex";
        btn.style.alignItems = "center";
        btn.style.backgroundColor = "#28a745";
        btn.style.color = "#fff";
        btn.style.border = "none";
        btn.style.padding = "6px 12px";
        btn.style.borderRadius = "4px";
        btn.style.cursor = "pointer";
        btn.style.fontWeight = "bold";

        filterButton.parentNode.insertBefore(btn, filterButton.nextSibling);

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            createOptionsModal();
        });
    }
}

function createOptionsModal() {
    if (document.getElementById('nfe-modal-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'nfe-modal-overlay';
    overlay.className = 'nfe-modal-overlay';

    const content = document.createElement('div');
    content.className = 'nfe-modal-content';

    content.innerHTML = `
        <div class="nfe-modal-header">
            <h3>Opções de Download</h3>
        </div>
        <div class="nfe-modal-body">
            <div class="nfe-option-group">
                <label class="nfe-checkbox-label">
                    <input type="checkbox" id="opt-xml" checked>
                    Baixar arquivos XML
                </label>
                <label class="nfe-checkbox-label">
                    <input type="checkbox" id="opt-pdf" checked>
                    Baixar arquivos PDF (DANFS-E)
                </label>
                <label class="nfe-checkbox-label">
                    <input type="checkbox" id="opt-report" checked>
                    Gerar Relatório PDF
                </label>
            </div>
        </div>
        <div class="nfe-modal-footer">
            <button class="btn-nfe-cancel" id="btn-nfe-cancel">Cancelar</button>
            <button class="btn-nfe-start" id="btn-nfe-start">Iniciar Download</button>
        </div>
    `;

    overlay.appendChild(content);
    document.body.appendChild(overlay);

    // Eventos
    document.getElementById('btn-nfe-cancel').addEventListener('click', () => {
        document.body.removeChild(overlay);
    });

    document.getElementById('btn-nfe-start').addEventListener('click', () => {
        const options = {
            xml: document.getElementById('opt-xml').checked,
            pdf: document.getElementById('opt-pdf').checked,
            report: document.getElementById('opt-report').checked
        };

        if (!options.xml && !options.pdf && !options.report) {
            alert("Selecione pelo menos uma opção!");
            return;
        }

        document.body.removeChild(overlay);

        // Limpa qualquer estado anterior e começa
        sessionStorage.removeItem(STORAGE_KEY);
        jaProcessandoPagina = true;

        // Salva estado inicial com opções
        saveStorageState({ active: true, options: options });

        processarDownloads(true);
    });
}

// Função principal de processamento
async function processarDownloads(isAuto = false) {
    // Atualiza UI se o botão existir
    const btn = document.getElementById('btn-baixar-xmls');
    if (btn) {
        btn.disabled = true;
        btn.style.backgroundColor = "#218838"; // Um verde levemente mais escuro para indicar 'pressionado'
        btn.querySelector('span').textContent = "Processando...";
        const spinner = btn.querySelector('.loader-spinner');
        if (spinner) spinner.style.display = 'inline-block';
    }

    try {
        // Registra a aba atual como crawler no background.js
        try {
            await chrome.runtime.sendMessage({ action: "registerCrawler" });
        } catch (e) {
            console.error("Erro ao registrar crawler no background script:", e);
        }

        // Prioriza a tabela dentro de #main-content e ignora eventuais tabelas em modais
        let rows = Array.from(document.querySelectorAll('#main-content table tbody tr'))
            .filter(tr => !tr.closest('.modal'));
        if (rows.length === 0) {
            rows = Array.from(document.querySelectorAll('table tbody tr'))
                .filter(tr => !tr.closest('.modal'));
        }
        if (rows.length === 0) throw new Error("Nenhuma linha encontrada.");

        // Carrega estado de controle e OPÇÕES
        let currentState = getStorageState() || { active: true, options: { xml: true, pdf: false, report: true } }; // Default fallback
        const options = currentState.options || { xml: true, pdf: true, report: true }; // Safety
        let newFiles = [];

        // --- LOOP DE DOWNLOAD ---
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];

            // --- EXTRAÇÃO VIA DATA ATTRIBUTES (Compatível com Emitidas e Recebidas) ---
            let valorRaw = row.dataset.valor;

            // --- Lógica para Notas Recebidas (onde data attributes podem não existir) ---
            if (!valorRaw) {
                const elValor = row.querySelector('.td-valor');
                if (elValor) valorRaw = elValor.textContent.trim();
            }
            const normalizarTexto = (txt) => (txt || "")
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toUpperCase();

            const situacaoDataNorm = normalizarTexto(row.dataset.situacao);
            const elSituacaoImg = row.querySelector('.td-situacao img');
            const situacaoTooltipNorm = normalizarTexto(
                elSituacaoImg?.getAttribute('data-original-title') || elSituacaoImg?.getAttribute('title')
            );
            const situacaoSrcNorm = normalizarTexto(elSituacaoImg?.getAttribute('src'));

            // Garante um valor padrão se ainda falhar
            if (!valorRaw) valorRaw = "0,00";
            const valorNumerico = parseFloat(valorRaw.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;

            // Classificação unificada para Notas Emitidas e Recebidas:
            // 1) Substituidas (inativa): substituída por outra NFS-e (ex: P105_NFSE_SUBSTITUIDA / "NFS-e substituída por outra NFS-e")
            // 2) Canceladas (inativa): cancelada (ex: tb-cancelada.svg / "NFS-e cancelada")
            // 3) Substitutas (ativa): emitida em substituição à outra NFS-e (ex: tb-subs.svg / "NFS-e emitida em substituição...")
            // 4) Confirmadas (ativa): emitida/gerada normalmente
            let situacao = "Outros";
            if (situacaoDataNorm.includes("SUBSTITUIDA") || situacaoTooltipNorm.includes("SUBSTITUIDA")) {
                situacao = "Substituidas";
            } else if (
                situacaoDataNorm.includes("CANCELAD") ||
                situacaoTooltipNorm.includes("CANCELAD") ||
                situacaoSrcNorm.includes("TB-CANCELADA")
            ) {
                situacao = "Canceladas";
            } else if (
                situacaoTooltipNorm.includes("EM SUBSTITUICAO") ||
                situacaoSrcNorm.includes("TB-SUBS")
            ) {
                situacao = "Substitutas";
            } else if (
                situacaoDataNorm.includes("CONFIRMADA") ||
                situacaoDataNorm.includes("GERADA") ||
                situacaoTooltipNorm.includes("CONFIRMADA") ||
                situacaoTooltipNorm.includes("GERADA") ||
                situacaoTooltipNorm.includes("EMITIDA") ||
                situacaoSrcNorm.includes("TB-GERADA")
            ) {
                situacao = "Confirmadas";
            }

            // Dados para o PDF
            const dataEmissao = (row.querySelector('.td-data') || row.querySelector('.td-datahora'))?.textContent.trim() || "";
            const competencia = row.querySelector('.td-competencia')?.textContent.trim() || "";
            const tomador = row.querySelector('.td-texto-grande')?.innerText.replace(/\s+/g, ' ').trim() || "";

            const rowInfo = [dataEmissao, tomador, `R$ ${valorRaw}`, competencia];

            // Lógica de encontrar o link
            let linkElement = row.querySelector('a[href*="/Download/NFSe/"]');
            let linkPdfElement = row.querySelector('a[href*="/Download/DANFSe/"]');

            // Fallback: Se realmente não achou, tenta clicar no menu para renderizar
            if (!linkElement || !linkPdfElement) {
                const menuIcon = row.querySelector('.glyphicon-option-vertical');
                const menuBtn = menuIcon ? menuIcon.closest('button, a') : null;
                if (menuBtn) {
                    menuBtn.click();
                    await new Promise(r => setTimeout(r, 50)); // Delay menor
                    if (!linkElement) linkElement = row.querySelector('a[href*="/Download/NFSe/"]');
                    if (!linkPdfElement) linkPdfElement = row.querySelector('a[href*="/Download/DANFSe/"]');
                    menuBtn.click(); // Fecha
                }
            }

            let xmlSalvoOuReport = false;

            if (linkElement && linkElement.href && options.xml) {
                const downloadUrl = linkElement.href;
                const idNota = downloadUrl.split('/').pop() || `nota_${Date.now()}_${i}`;
                const filename = `${idNota}.xml`;

                let tentarNovamente = true;
                while (tentarNovamente) {
                    tentarNovamente = false;

                    mostrarStatusFlutuante(`Aguardando CAPTCHA para XML da nota ${idNota}...`);
                    const result = await mostrarDialogoCaptcha(linkElement, filename, situacao, rowInfo, true);
                    if (result.status === "cancel") {
                        throw new Error("Processo cancelado pelo usuário.");
                    } else if (result.status === "skip") {
                        break;
                    } else if (result.status === "retry") {
                        tentarNovamente = true;
                    } else if (result.status === "completed") {
                        newFiles.push({
                            name: filename,
                            data: "", // Sem binário para o ZIP
                            status: situacao,
                            info: rowInfo,
                            valor: valorNumerico,
                            mimeType: "text/xml",
                            includeInZip: false // Não entra no ZIP
                        });
                        xmlSalvoOuReport = true;
                    }
                }
            }

            // Se a opção de relatório estiver marcada e o XML não foi processado (seja porque options.xml é falso ou porque pulamos/falhou o XML)
            if (options.report && !xmlSalvoOuReport) {
                const idNota = linkElement ? linkElement.href.split('/').pop() : `nota_${Date.now()}_${i}`;
                const filename = `${idNota}.xml`;
                newFiles.push({
                    name: filename,
                    data: "", // Sem dados binários para o ZIP
                    status: situacao,
                    info: rowInfo,
                    valor: valorNumerico,
                    mimeType: "text/xml",
                    includeInZip: false // Não entra no ZIP
                });
            }

            // --- CAPTURA DO PDF (DANFS-E) ---
            if (options.pdf && linkPdfElement && linkPdfElement.href) {
                const downloadUrlPdf = linkPdfElement.href;
                const idNotaPdf = downloadUrlPdf.split('/').pop() || `nota_${Date.now()}_${i}`;
                const filenamePdf = `${idNotaPdf}.pdf`;

                let tentarNovamentePdf = true;
                while (tentarNovamentePdf) {
                    tentarNovamentePdf = false;

                    mostrarStatusFlutuante(`Aguardando CAPTCHA para PDF da nota ${idNotaPdf}...`);
                    const result = await mostrarDialogoCaptcha(linkPdfElement, filenamePdf, situacao, rowInfo, false);
                    if (result.status === "cancel") {
                        throw new Error("Processo cancelado pelo usuário.");
                    } else if (result.status === "skip") {
                        break;
                    } else if (result.status === "retry") {
                        tentarNovamentePdf = true;
                    } else if (result.status === "completed") {
                        newFiles.push({
                            name: filenamePdf,
                            data: "",
                            status: situacao,
                            info: rowInfo,
                            valor: 0,
                            mimeType: "application/pdf",
                            includeInZip: false
                        });
                    }
                }
            }

            // Pausa curta para atualizar a UI
            await new Promise(r => setTimeout(r, 100));
        }

        // Adiciona os novos arquivos ao Banco de Dados (IndexedDB)
        if (newFiles.length > 0) {
            await openDB();
            for (const nf of newFiles) {
                // Salva cada arquivo individualmente no DB
                await saveFileToDB(nf);
            }
        }

        // Atualiza estado de controle (apenas flags, sem arquivos pesados)
        currentState.active = true;
        currentState.options = options; // Garante persistência das opções
        saveStorageState(currentState);

        // --- LÓGICA DE PAGINAÇÃO ---
        const proximaPagina = obterPaginaAtual() + 1;

        // Procura link para a próxima página
        const nextLink = document.querySelector(`a[href*="pg=${proximaPagina}"]`);

        if (nextLink) {
            mostrarStatusFlutuante(`Indo para página ${proximaPagina} em 3 segundos...`);

            // Não resetamos jaProcessandoPagina aqui para evitar condições de corrida (duplo init)
            // O reload da página limpará o estado naturalmente.

            await new Promise(r => setTimeout(r, 3000));
            nextLink.click();
        } else {
            // FIM DO PROCESSO
            mostrarStatusFlutuante("Fim da lista! Finalizando...");
            await finalizarProcesso();
        }

    } catch (error) {
        console.error(error);
        alert("Erro: " + error.message);
        sessionStorage.removeItem(STORAGE_KEY);
        resetarBotao();
    }
}

// Finaliza o processo, gera o relatório PDF (se marcado) e limpa a memória
async function finalizarProcesso() {

    // Recupera opções
    const state = getStorageState();
    const options = state ? state.options : { xml: true, pdf: true, report: true };

    // Recupera todos os arquivos do IndexedDB
    await openDB();
    const filesAll = await getAllFilesFromDB();

    if (filesAll.length === 0) {
        alert("Nenhum arquivo capturado.");
        sessionStorage.removeItem(STORAGE_KEY);
        resetarBotao();
        return;
    }

    // Gera Relatório PDF (Se opção marcada) e salva na mesma pasta dos outros arquivos
    if (options.report) {
        try {
            mostrarStatusFlutuante("Gerando relatório PDF...");
            // Passa todos os arquivos para o gerador de relatório (ele filtra internamente o que precisa)
            const pdfBlob = await gerarRelatorioPDF(filesAll);
            const dataStr = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
            const nomeArquivo = `Relatorio_Resumo_Notas_${dataStr}.pdf`;

            // Usa download nativo (mesmo mecanismo dos XMLs) para salvar na última pasta selecionada
            const url = URL.createObjectURL(pdfBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = nomeArquivo;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (e) {
            console.error("Erro ao gerar PDF:", e);
        }
    }

    alert("Processo concluído! Todas as notas foram salvas diretamente na sua pasta de Downloads.");

    // Limpeza final
    sessionStorage.removeItem(STORAGE_KEY);
    await clearDB(); // Limpa o banco de dados
    const aviso = document.getElementById('aviso-flutuante');
    if (aviso) aviso.remove();

    resetarBotao();
}

function resetarBotao() {
    const btn = document.getElementById('btn-baixar-xmls');
    if (btn) {
        btn.disabled = false;
        btn.style.backgroundColor = "#28a745"; // Volta para verde
        const btnText = document.getElementById('btn-text');
        if (btnText) btnText.textContent = "Baixar em Lote";
        const spinner = btn.querySelector('.loader-spinner');
        if (spinner) spinner.style.display = 'none';
    }
}

// --- UTILITÁRIOS ---

function obterPaginaAtual() {
    const params = new URLSearchParams(window.location.search);
    const pg = params.get('pg');
    return pg ? parseInt(pg) : 1;
}

function mostrarStatusFlutuante(texto) {
    let div = document.getElementById('aviso-flutuante');
    if (!div) {
        div = document.createElement('div');
        div.id = 'aviso-flutuante';
        div.style.cssText = "position:fixed; top:20px; right:20px; background: #28a745; color: #fff; padding: 15px; border-radius: 5px; z-index: 9999; font-family: sans-serif; box-shadow: 0 4px 6px rgba(0,0,0,0.2); font-weight: bold;";
        document.body.appendChild(div);
    }
    div.textContent = texto;
}

function blobToBase64(blob) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
    });
}

function base64ToBlob(base64, mimeType) {
    const byteString = atob(base64.split(',')[1]);
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++) {
        ia[i] = byteString.charCodeAt(i);
    }
    return new Blob([ab], { type: mimeType });
}

function getStorageState() {
    const data = sessionStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : null;
}

function saveStorageState(state) {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function downloadFile(blob, filename) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = function () {
            const dataUrl = reader.result;
            chrome.runtime.sendMessage({
                action: "downloadData",
                url: dataUrl,
                filename: filename
            }, () => resolve());
        };
        reader.readAsDataURL(blob);
    });
}



// Extrai o número da NFS-e a partir da chave de acesso nacional (50 dígitos: posições 24 a 36)
function extrairNumeroNota(chaveOuNome) {
    if (!chaveOuNome) return "-";
    const digitos = String(chaveOuNome).replace(/\D/g, '');
    if (digitos.length === 50) {
        return digitos.slice(23, 36).replace(/^0+/, '') || "0";
    }
    return "-";
}

// Obtém as datas do filtro de consulta (URL ?datainicio=&datafim= ou inputs do modal de filtros)
function obterDatasFiltroConsulta() {
    const params = new URLSearchParams(window.location.search);
    const dataInicio = (params.get('datainicio') || document.getElementById('datainicio')?.value || '').trim();
    const dataFim = (params.get('datafim') || document.getElementById('datafim')?.value || '').trim();
    return { dataInicio, dataFim };
}

// Obtém o período filtrado formatado para exibição no cabeçalho do relatório
function obterPeriodoConsulta() {
    const { dataInicio, dataFim } = obterDatasFiltroConsulta();
    if (dataInicio && dataFim) return `${dataInicio} a ${dataFim}`;
    if (dataInicio) return `A partir de ${dataInicio}`;
    if (dataFim) return `Até ${dataFim}`;
    return "";
}

// Extrai MM/AAAA de datas nos formatos "DD/MM/AA", "DD/MM/AA HH:mm", "DD/MM/AAAA", "DD/MM/AAAA HH:mm:ss" ou "MM/AAAA"
function extrairMesAno(texto) {
    if (!texto) return null;
    const str = String(texto).trim();
    const matchDataCompleta = str.match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
    if (matchDataCompleta) {
        const mes = matchDataCompleta[2];
        const ano = matchDataCompleta[3].length === 2 ? `20${matchDataCompleta[3]}` : matchDataCompleta[3];
        return `${mes}/${ano}`;
    }
    const matchMesAno = str.match(/\b(\d{2})\/(\d{4})\b/);
    if (matchMesAno) {
        return `${matchMesAno[1]}/${matchMesAno[2]}`;
    }
    return null;
}

// Converte "MM/AAAA" para número sequencial (ano * 12 + mes) para comparação de intervalos
function mesAnoParaIndice(mesAno) {
    if (!mesAno) return null;
    const [mes, ano] = mesAno.split('/').map(Number);
    if (!mes || !ano) return null;
    return ano * 12 + mes;
}

// Verifica se a competência difere do mês/ano da emissão OU está fora do período filtrado
function possuiCompetenciaDiferente(dataEmissao, competencia, intervaloFiltro = null) {
    const mesAnoComp = extrairMesAno(competencia);
    if (!mesAnoComp) return false;

    const mesAnoEmissao = extrairMesAno(dataEmissao);
    if (mesAnoEmissao && mesAnoEmissao !== mesAnoComp) {
        return true;
    }

    if (intervaloFiltro) {
        const compIdx = mesAnoParaIndice(mesAnoComp);
        if (compIdx !== null) {
            if (intervaloFiltro.inicio !== null && compIdx < intervaloFiltro.inicio) return true;
            if (intervaloFiltro.fim !== null && compIdx > intervaloFiltro.fim) return true;
        }
    }

    return false;
}

// Gera o PDF usando jsPDF e AutoTable (formato Paisagem / Landscape)
async function gerarRelatorioPDF(filesData) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const marginX = 12;

    doc.setFontSize(16);
    doc.text("Relatório de Notas Baixadas", marginX, 18);

    // Filtra apenas os XMLs para o relatório (evita duplicar linhas com PDF)
    const notasParaRelatorio = filesData.filter(f => !f.name.toLowerCase().endsWith('.pdf'));

    const { dataInicio, dataFim } = obterDatasFiltroConsulta();
    const periodo = obterPeriodoConsulta();
    const intervaloFiltro = (dataInicio || dataFim) ? {
        inicio: mesAnoParaIndice(extrairMesAno(dataInicio)),
        fim: mesAnoParaIndice(extrairMesAno(dataFim))
    } : null;

    const partesSubtitulo = [
        `Data de Geração: ${new Date().toLocaleDateString('pt-BR')}`,
        periodo ? `Período: ${periodo}` : null,
        `Total de Notas: ${notasParaRelatorio.length}`
    ].filter(Boolean);

    doc.setFontSize(10);
    doc.text(partesSubtitulo.join('   |   '), marginX, 25);

    // Colunas da tabela em paisagem (largura útil: 297 - 24 = 273 mm)
    const headers = [["Nº Nota", "Status", "Emissão", "Comp.", "Tomador / Prestador", "Valor", "Arquivo"]];
    let qtdCompetenciaDiferente = 0;

    const data = notasParaRelatorio.map(f => {
        const numeroNota = extrairNumeroNota(f.name);
        // f.info: [data, tomador/prestador, valorFormatado, competencia]
        if (Array.isArray(f.info) && f.info.length >= 3) {
            const compRaw = f.info[3] || "-";
            const compDiferente = possuiCompetenciaDiferente(f.info[0], compRaw, intervaloFiltro);
            if (compDiferente) qtdCompetenciaDiferente++;
            const comp = compDiferente ? `${compRaw} *` : compRaw;
            return [numeroNota, f.status, f.info[0], comp, f.info[1], f.info[2], f.name];
        }
        return [numeroNota, f.status, "-", "-", "-", "-", f.name];
    });

    // Calcula total geral e por status
    let valorTotal = 0;
    const totaisPorStatus = {};

    notasParaRelatorio.forEach(f => {
        if (f.valor) {
            valorTotal += f.valor;
            if (!totaisPorStatus[f.status]) totaisPorStatus[f.status] = 0;
            totaisPorStatus[f.status] += f.valor;
        }
    });

    const coresPorStatus = {
        Confirmadas: [21, 128, 61],   // Verde (ativa normal)
        Substitutas: [29, 78, 216],   // Azul (ativa emitida em substituição)
        Canceladas: [220, 38, 38],    // Vermelho (inativa cancelada)
        Substituidas: [126, 34, 206], // Roxo (inativa substituída por outra)
        Outros: [0, 0, 0]             // Preto
    };

    doc.autoTable({
        startY: 31,
        margin: { left: marginX, right: marginX, bottom: 14 },
        head: headers,
        body: data,
        theme: 'grid',
        styles: {
            fontSize: 8,
            cellPadding: 2.5,
            valign: 'middle',
            overflow: 'linebreak'
        },
        columnStyles: {
            0: { cellWidth: 20, halign: 'center' }, // Nº Nota
            1: { cellWidth: 24, halign: 'center' }, // Status
            2: { cellWidth: 27, halign: 'center' }, // Emissão
            3: { cellWidth: 25, halign: 'center' }, // Competência
            4: { cellWidth: 69 },                   // Tomador / Prestador
            5: { cellWidth: 26, halign: 'right' },  // Valor
            6: { cellWidth: 82, fontSize: 7 }       // Arquivo (cabe inteiro em 1 linha)
        },
        headStyles: {
            fillColor: [40, 167, 69],
            textColor: 255,
            fontStyle: 'bold'
        },
        didParseCell: function (hookData) {
            if (hookData.section === 'body' && hookData.column.index === 1) {
                const status = hookData.cell.raw;
                hookData.cell.styles.textColor = coresPorStatus[status] || [0, 0, 0];
                hookData.cell.styles.fontStyle = 'bold';
            }
            if (hookData.section === 'body' && hookData.column.index === 3) {
                const valorComp = hookData.cell.raw;
                if (typeof valorComp === 'string' && valorComp.endsWith('*')) {
                    hookData.cell.styles.textColor = [180, 83, 9];
                    hookData.cell.styles.fillColor = [254, 243, 199];
                    hookData.cell.styles.fontStyle = 'bold';
                }
            }
        }
    });

    // --- AREA DE TOTAIS ---
    let finalY = doc.lastAutoTable.finalY || 45;
    const pageHeight = doc.internal.pageSize.getHeight();
    const pageWidth = doc.internal.pageSize.getWidth();
    const alturaObservacao = qtdCompetenciaDiferente > 0 ? 18 : 0;
    const alturaResumo = 22 + Object.keys(totaisPorStatus).length * 6 + alturaObservacao;

    // Verifica dinamicamente se precisa de nova página para os totais (A4 paisagem = 210mm)
    if (finalY + alturaResumo > pageHeight - 16) {
        doc.addPage();
        finalY = 18;
    } else {
        finalY += 10;
    }

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("Resumo por Situação:", marginX, finalY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);

    let yOffset = finalY + 7;

    // Itera pelos status para imprimir os sub-totais com a mesma cor da coluna Status
    Object.keys(totaisPorStatus).forEach(status => {
        const totalStatus = totaisPorStatus[status];
        const cor = coresPorStatus[status] || [0, 0, 0];
        doc.setTextColor(...cor);
        const texto = `${status}: R$ ${totalStatus.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
        doc.text(texto, marginX, yOffset);
        yOffset += 6;
    });

    // Total Geral com destaque
    doc.setTextColor(0, 0, 0);
    yOffset += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12.5);
    doc.text(`Valor Total Geral: R$ ${valorTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, marginX, yOffset);

    // Observação sobre notas com competência diferente da data de emissão
    if (qtdCompetenciaDiferente > 0) {
        yOffset += 8;
        const larguraCaixa = pageWidth - marginX * 2;
        const textoObs = qtdCompetenciaDiferente === 1
            ? "(*) Atenção: Foi identificada 1 nota com competência diferente do período/mês de emissão (destacada com * na coluna Comp.). Atente-se a esta nota ao realizar a apuração fiscal do período."
            : `(*) Atenção: Foram identificadas ${qtdCompetenciaDiferente} notas com competência diferente do período/mês de emissão (destacadas com * na coluna Comp.). Atente-se a estas notas ao realizar a apuração fiscal do período.`;

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        const linhasObs = doc.splitTextToSize(textoObs, larguraCaixa - 8);
        const alturaCaixa = linhasObs.length * 4.5 + 5;

        if (yOffset + alturaCaixa > pageHeight - 12) {
            doc.addPage();
            yOffset = 18;
        }

        doc.setFillColor(254, 243, 199);
        doc.setDrawColor(217, 119, 6);
        doc.roundedRect(marginX, yOffset, larguraCaixa, alturaCaixa, 1.5, 1.5, 'FD');

        doc.setTextColor(146, 64, 14);
        doc.text(linhasObs, marginX + 4, yOffset + 5.5);
    }

    // --- RODAPÉ COM NUMERAÇÃO DE PÁGINAS ---
    const totalPages = doc.internal.getNumberOfPages();
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(120, 120, 120);

    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, pageHeight - 6, { align: 'right' });
    }

    return doc.output('blob');
}

// --- INDEXEDDB UTILS ---
const DB_NAME = "NFSe_Downloader_DB";
const DB_VERSION = 1;
const STORE_NAME = "files";

function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onerror = event => reject("Erro ao abrir DB: " + event.target.error);
        request.onsuccess = event => resolve(event.target.result);
        request.onupgradeneeded = event => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "name" });
            }
        };
    });
}

function saveFileToDB(fileObj) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = event => {
            const db = event.target.result;
            const transaction = db.transaction([STORE_NAME], "readwrite");
            const store = transaction.objectStore(STORE_NAME);
            const putRequest = store.put(fileObj);
            putRequest.onsuccess = () => resolve();
            putRequest.onerror = e => reject(e.target.error);
        };
        request.onerror = e => reject(e.target.error);
    });
}

function getAllFilesFromDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = event => {
            const db = event.target.result;
            const transaction = db.transaction([STORE_NAME], "readonly");
            const store = transaction.objectStore(STORE_NAME);
            const getAllRequest = store.getAll();
            getAllRequest.onsuccess = () => resolve(getAllRequest.result);
            getAllRequest.onerror = e => reject(e.target.error);
        };
        request.onerror = e => reject(e.target.error);
    });
}

function clearDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = event => {
            const db = event.target.result;
            const transaction = db.transaction([STORE_NAME], "readwrite");
            const store = transaction.objectStore(STORE_NAME);
            const clearRequest = store.clear();
            clearRequest.onsuccess = () => resolve();
            clearRequest.onerror = e => reject(e.target.error);
        };
        request.onerror = e => reject(e.target.error);
    });
}

init();
setInterval(init, 2000); // Check de segurança