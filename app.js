/* app.js */
/* Core Logic for Card Query Application */

// Global State
let mensalistas = [];
let debito = [];
let filteredResults = [];
let currentPage = 1;
const ITEMS_PER_PAGE = 30;

// IndexedDB Helper
const DB_NAME = 'CartoesDB';
const DB_VERSION = 1;
const STORE_NAME = 'planilhas';

function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        
        request.onupgradeneeded = function(e) {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME);
            }
        };
        
        request.onsuccess = function(e) {
            resolve(e.target.result);
        };
        
        request.onerror = function(e) {
            reject(e.target.error);
        };
    });
}

function getFromDB(key) {
    return initDB().then(db => {
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.get(key);
            
            request.onsuccess = function() {
                resolve(request.result);
            };
            
            request.onerror = function() {
                reject(request.error);
            };
        });
    });
}

function saveToDB(key, data) {
    return initDB().then(db => {
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.put(data, key);
            
            transaction.oncomplete = function() {
                resolve();
            };
            
            transaction.onerror = function() {
                reject(transaction.error);
            };
        });
    });
}

function clearDB() {
    return initDB().then(db => {
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.clear();
            
            transaction.oncomplete = function() {
                resolve();
            };
            
            transaction.onerror = function() {
                reject(transaction.error);
            };
        });
    });
}

// Normalization Helpers
function normalizeString(str) {
    if (str === undefined || str === null) return '';
    return str.toString().toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // Remove acentos
        .trim();
}

function normalizePlate(str) {
    if (!str) return '';
    return str.toString().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizePhone(str) {
    if (!str) return '';
    return str.toString().replace(/[^0-9]/g, '');
}

// Date Handling Helpers
function parseDate(dateStr) {
    if (!dateStr) return null;
    
    // Check if it's already a Date object
    if (dateStr instanceof Date) return dateStr;
    
    // Check if it is a number (Excel date code)
    if (!isNaN(dateStr) && parseFloat(dateStr) > 0) {
        // Excel serial date to JS Date
        return new Date((parseFloat(dateStr) - 25569) * 86400 * 1000);
    }
    
    // Standard format DD/MM/YYYY
    const parts = dateStr.toString().split('/');
    if (parts.length === 3) {
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // 0-based month
        const year = parseInt(parts[2], 10);
        return new Date(year, month, day);
    }
    
    // Try native parsing
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? null : d;
}

function formatDisplayDate(dateObj) {
    if (!dateObj) return 'N/A';
    
    // Check if epoch 01/01/1970
    if (dateObj.getFullYear() === 1970 && dateObj.getMonth() === 0 && dateObj.getDate() === 1) {
        return 'Sem Expiração';
    }
    
    const day = String(dateObj.getDate()).padStart(2, '0');
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const year = dateObj.getFullYear();
    return `${day}/${month}/${year}`;
}

// Determine status
function getCardStatus(card, type) {
    // 1. Mensalista
    if (type === 'mensalista') {
        const nome = (card['Nome'] || '').toUpperCase();
        if (nome.includes('CANCELADO')) {
            return { code: 'cancelled', label: 'Cancelado' };
        }
        
        const fimStr = card['Fim'];
        if (!fimStr) return { code: 'active', label: 'Ativo' };
        
        const dateFim = parseDate(fimStr);
        if (!dateFim) return { code: 'active', label: 'Ativo' };
        
        const today = new Date();
        today.setHours(0,0,0,0);
        
        if (dateFim < today) {
            return { code: 'expired', label: 'Expirado' };
        }
        return { code: 'active', label: 'Ativo' };
    }
    
    // 2. Pré-Pago (Débito)
    const fimStr = card['FIM'];
    const saldo = parseFloat(card['SALDO']);
    
    // Check end date
    if (fimStr) {
        const dateFim = parseDate(fimStr);
        if (dateFim) {
            const today = new Date();
            today.setHours(0,0,0,0);
            
            // Check if it is Unix epoch 01/01/1970 (represents no expiration in many legacy systems)
            const isEpoch = dateFim.getFullYear() === 1970 && dateFim.getMonth() === 0 && dateFim.getDate() === 1;
            
            if (!isEpoch && dateFim < today) {
                return { code: 'expired', label: 'Expirado' };
            }
        }
    }
    
    // Active if it has positive balance or just no expiration
    return { code: 'active', label: 'Ativo' };
}

// Gerar número de cartão mensalista: 10 + customer (2 digitos) + número (2 digitos)
function generateMensalistaCardNumber(customer, numero) {
    const custVal = String(customer !== undefined && customer !== null ? customer : '').trim();
    const numVal = String(numero !== undefined && numero !== null ? numero : '').trim();
    
    const custPad = custVal.padStart(2, '0');
    const numPad = numVal.padStart(2, '0');
    return '10' + custPad + numPad;
}

// Obter nome descritivo do grupo
function getGroupLabel(groupVal) {
    const val = String(groupVal !== undefined && groupVal !== null ? groupVal : '').trim();
    if (val === '1') return 'Mensalista Externo';
    if (val === '2') return 'Lojista ou Funcionário';
    if (val === '3') return 'FREE';
    return val || 'N/A';
}

// Currency Format
function formatCurrency(val) {
    let num = 0;
    if (typeof val === 'number') {
        num = val;
    } else if (val) {
        // Strip R$, spaces, convert comma to dot
        const clean = val.toString()
            .replace('R$', '')
            .replace(/\s+/g, '')
            .replace(/\./g, '')
            .replace(',', '.');
        num = parseFloat(clean) || 0;
    }
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
}

// Load Application Data
async function loadData() {
    showLoading(true);
    
    try {
        // 1. Try to load from IndexedDB
        const localMensalistas = await getFromDB('mensalistas');
        const localDebito = await getFromDB('debito');
        
        if (localMensalistas && localMensalistas.length > 0) {
            mensalistas = localMensalistas;
            console.log('Mensalistas carregados do banco local (IndexedDB)');
        } else if (typeof MENSALISTAS_DATA !== 'undefined') {
            mensalistas = MENSALISTAS_DATA;
            console.log('Mensalistas carregados do arquivo data_mensalistas.js');
        }
        
        if (localDebito && localDebito.length > 0) {
            debito = localDebito;
            console.log('Pré-pago (Débito) carregados do banco local (IndexedDB)');
        } else if (typeof DEBITO_DATA !== 'undefined') {
            debito = DEBITO_DATA;
            console.log('Pré-pago (Débito) carregados do arquivo data_debito.js');
        }
        
        calculateStats();
        
        // Show status on settings panel
        updateDataStatusInfo();
        
    } catch (err) {
        console.error('Erro ao carregar dados:', err);
        showToast('Erro ao carregar banco de dados local.', 'error');
    } finally {
        showLoading(false);
    }
}

// Update settings UI information about data versions
function updateDataStatusInfo() {
    const mStatus = document.getElementById('mensalistas-status');
    const dStatus = document.getElementById('debito-status');
    
    if (mStatus) {
        if (mensalistas.length > 0) {
            mStatus.innerHTML = `Carregada: <strong>${mensalistas.length} registros</strong>`;
            mStatus.classList.remove('text-muted');
            mStatus.classList.add('text-accent');
        } else {
            mStatus.innerHTML = 'Pendente de importação';
            mStatus.classList.add('text-muted');
        }
    }
    
    if (dStatus) {
        if (debito.length > 0) {
            dStatus.innerHTML = `Carregada: <strong>${debito.length} registros</strong>`;
            dStatus.classList.remove('text-muted');
            dStatus.classList.add('text-accent');
        } else {
            dStatus.innerHTML = 'Pendente de importação';
            dStatus.classList.add('text-muted');
        }
    }
}

// Calculate Dashboard Stats
function calculateStats() {
    // 1. Mensalistas válidos
    let mensalistasValidos = 0;
    // 2. Mensalistas externos válidos
    let mensalistasExternosValidos = 0;
    
    mensalistas.forEach(card => {
        if (getCardStatus(card, 'mensalista').code === 'active') {
            mensalistasValidos++;
            const grupoVal = String(card['Grupo']).trim();
            if (grupoVal === '1') {
                mensalistasExternosValidos++;
            }
        }
    });
    
    // 3. Alunos Academia válidos (Prepaid >= 90000)
    let academiaValidos = 0;
    // 4. Outros Pré-Pagos válidos (Prepaid < 90000)
    let outrosPrepagosValidos = 0;
    
    debito.forEach(card => {
        if (getCardStatus(card, 'debito').code === 'active') {
            const num = parseInt(card['NÚMERO'], 10);
            if (!isNaN(num) && num >= 90000) {
                academiaValidos++;
            } else {
                outrosPrepagosValidos++;
            }
        }
    });
    
    // Render Stats
    document.getElementById('stat-mensalistas-validos').innerText = mensalistasValidos.toLocaleString('pt-BR');
    document.getElementById('stat-mensalistas-externos-validos').innerText = mensalistasExternosValidos.toLocaleString('pt-BR');
    document.getElementById('stat-academia-validos').innerText = academiaValidos.toLocaleString('pt-BR');
    document.getElementById('stat-outros-prepagos-validos').innerText = outrosPrepagosValidos.toLocaleString('pt-BR');
}

// Search Logic (Fast and Optimized)
function performSearch() {
    const queryInput = document.getElementById('search-input');
    const query = normalizeString(queryInput.value);
    
    // Toggle close button on search bar
    const clearBtn = document.getElementById('clear-search-btn');
    if (query.length > 0) {
        clearBtn.style.display = 'block';
    } else {
        clearBtn.style.display = 'none';
        renderWelcomeScreen();
        return;
    }
    
    // Filters
    const includePrepaid = document.getElementById('chk-prepaid').checked;
    const includeMensalistas = document.getElementById('chk-mensalistas').checked;
    
    // Selected status
    const activeFilterBtn = document.querySelector('.btn-toggle.active[data-status]');
    const statusFilter = activeFilterBtn ? activeFilterBtn.dataset.status : 'all'; // 'all', 'active', 'expired', 'cancelled'
    
    let results = [];
    
    const normalizedQuery = normalizeString(query);
    const queryAsPlate = normalizePlate(query);
    const queryAsPhone = normalizePhone(query);
    
    // 1. Search in Prepaid
    if (includePrepaid) {
        for (let i = 0; i < debito.length; i++) {
            const card = debito[i];
            const num = (card['NÚMERO'] || '').toString();
            const nome = normalizeString(card['NOME']);
            const placa = normalizePlate(card['PLACA VEÍCULO']);
            const tel = normalizePhone(card['TELEFONE']);
            
            const isGymStudent = parseInt(num, 10) >= 90000;
            const matchGym = isGymStudent && (
                normalizedQuery.includes('aluno') || 
                normalizedQuery.includes('academia') || 
                normalizedQuery.includes('gym')
            );
            
            // Check match
            const match = num.includes(query) || 
                          nome.includes(normalizedQuery) || 
                          (queryAsPlate && placa.includes(queryAsPlate)) || 
                          (queryAsPhone && tel.includes(queryAsPhone)) ||
                          matchGym;
            
            if (match) {
                const status = getCardStatus(card, 'debito');
                if (statusFilter === 'all' || status.code === statusFilter) {
                    results.push({
                        data: card,
                        type: 'debito',
                        status: status,
                        title: card['NOME'] || 'SEM NOME',
                        number: num,
                        group: getGroupLabel(card['GRUPO']),
                        plate: card['PLACA VEÍCULO'] || '',
                        phone: card['TELEFONE'] || '',
                        start: parseDate(card['INÍCIO']),
                        end: parseDate(card['FIM'])
                    });
                }
            }
        }
    }
    
    // 2. Search in Mensalistas
    if (includeMensalistas) {
        for (let i = 0; i < mensalistas.length; i++) {
            const card = mensalistas[i];
            const num = generateMensalistaCardNumber(card['Customer'], card['Número']);
            const nome = normalizeString(card['Nome']);
            const placa = normalizePlate(card['Placa Veículo']);
            const tel = normalizePhone(card['Telefone']);
            
            const match = num.includes(query) || 
                          nome.includes(normalizedQuery) || 
                          (queryAsPlate && placa.includes(queryAsPlate)) || 
                          (queryAsPhone && tel.includes(queryAsPhone));
            
            if (match) {
                const status = getCardStatus(card, 'mensalista');
                if (statusFilter === 'all' || status.code === statusFilter) {
                    results.push({
                        data: card,
                        type: 'mensalista',
                        status: status,
                        title: card['Nome'] || 'SEM NOME',
                        number: num,
                        group: getGroupLabel(card['Grupo']),
                        plate: card['Placa Veículo'] || '',
                        phone: card['Telefone'] || '',
                        start: parseDate(card['Início']),
                        end: parseDate(card['Fim']),
                        customer: card['Customer'],
                        cardType: card['Tipo'],
                        ln: card['L / N']
                    });
                }
            }
        }
    }
    
    filteredResults = results;
    currentPage = 1;
    renderResults();
}

// Render Results Grid
function renderResults() {
    const grid = document.getElementById('results-grid');
    const countEl = document.getElementById('results-count');
    
    countEl.innerText = `${filteredResults.length} cartões encontrados`;
    
    if (filteredResults.length === 0) {
        grid.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon"><i data-lucide="frown"></i></div>
                <h3>Nenhum resultado encontrado</h3>
                <p>Nenhum cartão corresponde aos termos pesquisados ou aos filtros selecionados. Tente ajustar os termos ou filtros.</p>
            </div>
        `;
        lucide.createIcons();
        return;
    }
    
    grid.innerHTML = '';
    loadMoreResults(false);
}

function loadMoreResults(append = true) {
    const grid = document.getElementById('results-grid');
    
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, filteredResults.length);
    
    let html = '';
    
    for (let i = startIndex; i < endIndex; i++) {
        const item = filteredResults[i];
        
        let statusBadge = '';
        if (item.status.code === 'active') {
            statusBadge = '<span class="card-status status-active"></span>';
        } else if (item.status.code === 'expired') {
            statusBadge = '<span class="card-status status-expired"></span>';
        } else {
            statusBadge = '<span class="card-status status-cancelled"></span>';
        }
        
        let typeBadge = '';
        if (item.type === 'debito') {
            const isGym = parseInt(item.number, 10) >= 90000;
            if (isGym) {
                typeBadge = '<span class="card-badge badge-prepaid" style="background: rgba(99, 102, 241, 0.1); color: #818cf8; border-color: rgba(99, 102, 241, 0.2);">Academia</span>';
            } else {
                typeBadge = '<span class="card-badge badge-prepaid">Pré-Pago</span>';
            }
        } else {
            typeBadge = '<span class="card-badge badge-mensalista">Mensalista</span>';
        }
        
        let extraField = '';
        if (item.type === 'debito') {
            extraField = `
                <div class="balance-container">
                    <span class="balance-label">Saldo</span>
                    <span class="balance-value">${formatCurrency(item.data['SALDO'])}</span>
                </div>
            `;
        } else {
            extraField = `
                <div class="info-item">
                    <span class="info-label">Tipo Mensalidade</span>
                    <span class="info-value">${item.cardType || 'N/A'}</span>
                </div>
                <div class="info-item">
                    <span class="info-label">L / N (Liberado)</span>
                    <span class="info-value">${item.ln || 'N/A'}</span>
                </div>
            `;
        }
        
        const plateDisplay = item.plate ? item.plate : '<span class="text-muted">Não cadastrada</span>';
        const phoneDisplay = item.phone ? item.phone : '<span class="text-muted">Não cadastrado</span>';
        
        html += `
            <div class="card" onclick="openDetailsModal(${i})">
                <div class="card-header-row">
                    <div>
                        <div class="card-title">${item.title}</div>
                        <div class="card-subtitle">Nº Cartão: <strong class="mono">${item.number}</strong></div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                        ${statusBadge}
                        ${typeBadge}
                    </div>
                </div>
                
                <div class="card-body">
                    <div class="info-item">
                        <span class="info-label">Grupo</span>
                        <span class="info-value">${item.group}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Placa</span>
                        <span class="info-value mono">${plateDisplay}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Telefone</span>
                        <span class="info-value">${phoneDisplay}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Vencimento</span>
                        <span class="info-value">${formatDisplayDate(item.end)}</span>
                    </div>
                    ${extraField}
                </div>
                
                <div class="card-footer">
                    <span style="font-size: 0.75rem; color: var(--text-muted);">
                        Início: ${formatDisplayDate(item.start)}
                    </span>
                    <span style="font-size: 0.75rem; color: var(--primary); font-weight: 600; display: flex; align-items: center; gap: 2px;">
                        Ver Detalhes <i data-lucide="chevron-right" style="width: 14px; height: 14px;"></i>
                    </span>
                </div>
            </div>
        `;
    }
    
    if (append) {
        // Create a temporary element to hold the new items
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = html;
        while (tempDiv.firstChild) {
            grid.appendChild(tempDiv.firstChild);
        }
    } else {
        grid.innerHTML = html;
    }
    
    // Render load more button if needed
    const loadMoreContainer = document.getElementById('load-more-container');
    if (endIndex < filteredResults.length) {
        loadMoreContainer.innerHTML = `
            <button class="btn btn-secondary" onclick="nextPage()">Carregar Mais Resultados</button>
        `;
    } else {
        loadMoreContainer.innerHTML = '';
    }
    
    lucide.createIcons();
}

function nextPage() {
    currentPage++;
    loadMoreResults(true);
}

function renderWelcomeScreen() {
    const grid = document.getElementById('results-grid');
    const countEl = document.getElementById('results-count');
    
    countEl.innerText = '';
    grid.innerHTML = `
        <div class="empty-state" style="border-style: solid;">
            <div class="empty-state-icon"><i data-lucide="search" style="stroke-width: 1.5; color: var(--primary);"></i></div>
            <h3>Busca Rápida de Cartões</h3>
            <p>Digite o número do cartão, nome do cliente, telefone ou placa de veículo no campo acima para pesquisar instantaneamente.</p>
        </div>
    `;
    lucide.createIcons();
}

// Open Detail Modal
function openDetailsModal(index) {
    const item = filteredResults[index];
    const modal = document.getElementById('details-modal');
    
    // Set class for card preview based on type
    const cardPreview = document.getElementById('modal-card-preview');
    cardPreview.className = 'modal-card-display';
    cardPreview.style.background = ''; // reset style
    if (item.type === 'debito') {
        const isGym = parseInt(item.number, 10) >= 90000;
        cardPreview.classList.add('modal-card-display-prepaid');
        if (isGym) {
            document.getElementById('modal-card-type-label').innerText = 'CARTÃO ACADEMIA';
            cardPreview.style.background = 'linear-gradient(135deg, #1e1b4b, #312e81)';
        } else {
            document.getElementById('modal-card-type-label').innerText = 'CARTÃO PRÉ-PAGO';
        }
    } else {
        document.getElementById('modal-card-type-label').innerText = 'CREDENCIAIS MENSALISTA';
    }
    
    // Set modal content
    // Set modal content
    let displayNum = item.number;
    if (item.number.length === 6) {
        displayNum = item.number.substring(0, 2) + ' ' + item.number.substring(2, 4) + ' ' + item.number.substring(4, 6);
    } else {
        displayNum = item.number.replace(/\B(?=(\d{4})+(?!\d))/g, " ");
    }
    document.getElementById('modal-card-number').innerText = displayNum;
    document.getElementById('modal-card-holder').innerText = item.title;
    
    // Grid Details
    const detailsGrid = document.getElementById('modal-details-grid');
    
    const isGym = item.type === 'debito' && parseInt(item.number, 10) >= 90000;
    let rows = `
        <div class="modal-info-block">
            <div class="modal-info-label">Tipo de Cadastro</div>
            <div class="modal-info-value" style="color: ${
                item.type === 'debito' ? (isGym ? '#818cf8' : 'var(--accent)') : 'var(--secondary)'
            }">
                ${item.type === 'debito' ? (isGym ? 'Pré-Pago (Academia)' : 'Pré-Pago (Débito)') : 'Mensalista'}
            </div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Status do Cartão</div>
            <div class="modal-info-value" style="color: ${
                item.status.code === 'active' ? 'var(--accent)' : 
                item.status.code === 'expired' ? 'var(--warning)' : 'var(--danger)'
            }">
                ● ${item.status.label}
            </div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Nome do Titular</div>
            <div class="modal-info-value">${item.title}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Número do Cartão</div>
            <div class="modal-info-value mono">${item.number}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Placa do Veículo</div>
            <div class="modal-info-value mono">${item.plate || 'Não cadastrada'}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Telefone</div>
            <div class="modal-info-value">${item.phone || 'Não cadastrado'}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Grupo</div>
            <div class="modal-info-value">${item.group}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Data de Início</div>
            <div class="modal-info-value">${formatDisplayDate(item.start)}</div>
        </div>
        <div class="modal-info-block">
            <div class="modal-info-label">Data de Vencimento</div>
            <div class="modal-info-value">${formatDisplayDate(item.end)}</div>
        </div>
    `;
    
    if (item.type === 'debito') {
        rows += `
            <div class="modal-info-block" style="grid-column: span 2; background: rgba(16, 185, 129, 0.05); border-color: rgba(16, 185, 129, 0.2);">
                <div class="modal-info-label" style="color: var(--accent);">Saldo Disponível</div>
                <div class="modal-info-value mono" style="color: var(--accent); font-size: 1.4rem; font-weight: 800;">
                    ${formatCurrency(item.data['SALDO'])}
                </div>
            </div>
        `;
    } else {
        rows += `
            <div class="modal-info-block">
                <div class="modal-info-label">Customer ID</div>
                <div class="modal-info-value">${item.customer !== undefined ? item.customer : 'N/A'}</div>
            </div>
            <div class="modal-info-block">
                <div class="modal-info-label">Tipo Mensalidade</div>
                <div class="modal-info-value">${item.cardType || 'N/A'}</div>
            </div>
            <div class="modal-info-block">
                <div class="modal-info-label">Liberação L / N</div>
                <div class="modal-info-value">${item.ln || 'N/A'}</div>
            </div>
        `;
    }
    
    detailsGrid.innerHTML = rows;
    
    modal.classList.add('active');
}

function closeDetailsModal() {
    const modal = document.getElementById('details-modal');
    modal.classList.remove('active');
}

// Side drawer for Settings
function toggleSettings(open) {
    const settings = document.getElementById('settings-drawer');
    if (open) {
        settings.classList.add('active');
    } else {
        settings.classList.remove('active');
    }
}

// Drag & Drop Spreadsheet Parsing using SheetJS
function initExcelDropzone() {
    const dropzoneM = document.getElementById('dropzone-mensalistas');
    const dropzoneD = document.getElementById('dropzone-debito');
    
    setupDropzone(dropzoneM, 'mensalistas');
    setupDropzone(dropzoneD, 'debito');
}

function setupDropzone(el, type) {
    const fileInput = el.querySelector('input[type="file"]');
    
    el.addEventListener('click', () => {
        fileInput.click();
    });
    
    el.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.style.borderColor = 'var(--primary)';
        el.style.backgroundColor = 'var(--primary-glow)';
    });
    
    el.addEventListener('dragleave', () => {
        el.style.borderColor = 'var(--border-color)';
        el.style.backgroundColor = 'rgba(255, 255, 255, 0.01)';
    });
    
    el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.style.borderColor = 'var(--border-color)';
        el.style.backgroundColor = 'rgba(255, 255, 255, 0.01)';
        
        if (e.dataTransfer.files.length > 0) {
            handleExcelFile(e.dataTransfer.files[0], type, el);
        }
    });
    
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleExcelFile(e.target.files[0], type, el);
        }
    });
}

function handleExcelFile(file, type, el) {
    const feedback = el.querySelector('.upload-feedback');
    feedback.style.display = 'block';
    feedback.className = 'upload-feedback';
    feedback.innerText = 'Lendo arquivo...';
    
    const reader = new FileReader();
    
    reader.onload = function(e) {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            
            if (workbook.SheetNames.length === 0) {
                throw new Error('O arquivo Excel está vazio.');
            }
            
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const parsedData = XLSX.utils.sheet_to_json(worksheet);
            
            if (parsedData.length === 0) {
                throw new Error('Nenhum registro encontrado na primeira página.');
            }
            
            // Basic structures validation
            const sample = parsedData[0];
            
            if (type === 'mensalistas') {
                // Should contain something representing mensalistas
                const hasCol = 'Customer' in sample || 'Grupo' in sample || 'Tipo' in sample;
                if (!hasCol) {
                    throw new Error('Planilha de Mensalistas inválida. Verifique se contém as colunas corretas (Customer, Grupo, Tipo, etc.)');
                }
                mensalistas = parsedData;
                saveToDB('mensalistas', parsedData).then(() => {
                    feedback.innerText = `Sucesso! ${parsedData.length} registros importados.`;
                    feedback.classList.add('text-accent');
                    calculateStats();
                    updateDataStatusInfo();
                    showToast('Planilha de Mensalistas importada com sucesso!');
                    performSearch(); // Refresh search if active
                });
            } else {
                // Prepaid/Debito
                const hasCol = 'SALDO' in sample || 'NÚMERO' in sample || 'FIM' in sample;
                if (!hasCol) {
                    throw new Error('Planilha de Cartões de Débito inválida. Verifique se contém as colunas corretas (NÚMERO, SALDO, etc.)');
                }
                debito = parsedData;
                saveToDB('debito', parsedData).then(() => {
                    feedback.innerText = `Sucesso! ${parsedData.length} registros importados.`;
                    feedback.classList.add('text-accent');
                    calculateStats();
                    updateDataStatusInfo();
                    showToast('Planilha de Cartões de Débito importada com sucesso!');
                    performSearch(); // Refresh search if active
                });
            }
            
        } catch (err) {
            console.error(err);
            feedback.innerText = `Erro: ${err.message}`;
            feedback.classList.add('error');
            showToast(`Erro ao ler Excel: ${err.message}`, 'error');
        }
    };
    
    reader.onerror = function() {
        feedback.innerText = 'Erro ao ler arquivo.';
        feedback.classList.add('error');
    };
    
    reader.readAsArrayBuffer(file);
}

// Restore default cached files
function restoreDefaultData() {
    if (confirm('Deseja realmente limpar as planilhas importadas e restaurar os dados originais do projeto?')) {
        showLoading(true);
        clearDB().then(() => {
            // Re-read from script globals
            if (typeof MENSALISTAS_DATA !== 'undefined') {
                mensalistas = MENSALISTAS_DATA;
            } else {
                mensalistas = [];
            }
            
            if (typeof DEBITO_DATA !== 'undefined') {
                debito = DEBITO_DATA;
            } else {
                debito = [];
            }
            
            calculateStats();
            updateDataStatusInfo();
            
            // Clear dropzone feedbacks
            document.querySelectorAll('.upload-feedback').forEach(el => {
                el.style.display = 'none';
            });
            
            showToast('Dados restaurados com sucesso para os originais!');
            performSearch();
            showLoading(false);
        }).catch(err => {
            console.error(err);
            showToast('Erro ao limpar banco de dados local.', 'error');
            showLoading(false);
        });
    }
}

// Show/Hide Loading overlay
function showLoading(show) {
    // If we want a spinner, we can trigger it, but for our optimized search it is instant.
    // We will show a tiny text indicator in the statistics or search info if loading files.
}

// Toast Notifications helper
function showToast(message, type = 'success') {
    const toast = document.getElementById('toast');
    const toastText = document.getElementById('toast-text');
    const toastIcon = document.getElementById('toast-icon');
    
    toastText.innerText = message;
    
    if (type === 'error') {
        toast.style.borderColor = 'var(--danger)';
        toastIcon.innerHTML = '<i data-lucide="alert-triangle" style="color: var(--danger);"></i>';
    } else {
        toast.style.borderColor = 'var(--border-color-focus)';
        toastIcon.innerHTML = '<i data-lucide="check-circle-2" style="color: var(--accent);"></i>';
    }
    
    lucide.createIcons();
    toast.classList.add('active');
    
    setTimeout(() => {
        toast.classList.remove('active');
    }, 3000);
}

// Setup Event Listeners
function initApp() {
    // Welcome Screen
    renderWelcomeScreen();
    
    // Load initial data
    loadData();
    
    // Search input typing with debounce (150ms)
    let searchTimeout = null;
    document.getElementById('search-input').addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            performSearch();
        }, 150);
    });
    
    // Clear search button
    document.getElementById('clear-search-btn').addEventListener('click', () => {
        const queryInput = document.getElementById('search-input');
        queryInput.value = '';
        performSearch();
    });
    
    // Filters triggers
    document.getElementById('chk-prepaid').addEventListener('change', performSearch);
    document.getElementById('chk-mensalistas').addEventListener('change', performSearch);
    
    // Status buttons triggers
    document.querySelectorAll('.btn-toggle[data-status]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            // Remove active from others
            document.querySelectorAll('.btn-toggle[data-status]').forEach(b => b.classList.remove('active'));
            // Add active to clicked
            btn.classList.add('active');
            performSearch();
        });
    });
    
    // Close modal clicking outside
    const modal = document.getElementById('details-modal');
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeDetailsModal();
        }
    });
    
    // Esc key closes modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeDetailsModal();
            toggleSettings(false);
        }
    });
    
    // Setup drag and drop
    initExcelDropzone();
}

// Run init when DOM is ready
document.addEventListener('DOMContentLoaded', initApp);
