// ==UserScript==
// @name         Integração Múltipla - Zendesk, Amigo & AutoISP
// @namespace    http://tampermonkey.net/
// @version      2.5
// @description  Balão Avançado Inteligente (Busca Exata + Tabela Simplificada)
// @author       Samuel Luiz
// @match        https://plataforma.sejaamigo.com.br/*
// @match        https://brasiltecparsupport.zendesk.com/agent/*
// @match        https://autoisp.brasiltecpar.com.br/subscribers*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      plataforma.sejaamigo.com.br
// @connect      api.macvendors.com
// @updateURL    https://github.com/samueloliveira-BTP/Zendesk/raw/refs/heads/main/Integra%C3%A7%C3%A3o-M%C3%BAltipla.user.js
// @downloadURL  https://github.com/samueloliveira-BTP/Zendesk/raw/refs/heads/main/Integra%C3%A7%C3%A3o-M%C3%BAltipla.user.js
// ==/UserScript==

(function() {
    'use strict';

    const URL_AMIGO = 'plataforma.sejaamigo.com.br';
    const URL_ZENDESK = 'brasiltecparsupport.zendesk.com';
    const URL_AUTOISP = 'autoisp.brasiltecpar.com.br';

    // -----------------------------------------------------
    // MOTORES DE BUSCA
    // -----------------------------------------------------
    function gmFetch(url, method="GET", data=null, headers={}) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: method,
                url: url,
                data: data,
                headers: headers,
                withCredentials: true,
                onload: function(res) {
                    if (res.finalUrl && res.finalUrl.includes('/login') || res.responseText.includes('page-signin-modal')) {
                        reject('LOGIN_REQUIRED');
                    } else {
                        resolve(res.responseText);
                    }
                },
                onerror: function(err) { reject('NETWORK_ERROR'); }
            });
        });
    }

    const cacheFabricantes = {};
    function buscarFabricante(mac) {
        return new Promise((resolve) => {
            let cleanMac = mac.trim();
            if (!cleanMac || cleanMac === "N/A") { resolve(""); return; }
            if (cacheFabricantes[cleanMac]) { resolve(cacheFabricantes[cleanMac]); return; }

            GM_xmlhttpRequest({
                method: "GET",
                url: "https://api.macvendors.com/" + encodeURIComponent(cleanMac),
                onload: function (response) {
                    if (response.status === 200 && response.responseText) {
                        const vendor = response.responseText;
                        cacheFabricantes[cleanMac] = vendor;
                        resolve(vendor);
                    } else {
                        resolve("Desconhecido");
                    }
                },
                onerror: function () { resolve("Erro"); }
            });
        });
    }

    // -----------------------------------------------------
    // FUNÇÃO CAMALEÃO (Tema Claro/Escuro do Zendesk)
    // -----------------------------------------------------
    function getThemeColors(baseElement) {
        let el = baseElement;
        let isDark = false;
        while (el && el !== document) {
            let bg = window.getComputedStyle(el).backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                if (match) {
                    const r = parseInt(match[1]), g = parseInt(match[2]), b = parseInt(match[3]);
                    isDark = ((r * 299 + g * 587 + b * 114) / 1000) < 128;
                }
                break;
            }
            el = el.parentNode;
        }
        return {
            bg: isDark ? '#2b2b2b' : '#ffffff',
            border: isDark ? '#444' : '#d8dcde',
            title: isDark ? '#fff' : '#333',
            label: isDark ? '#aaa' : '#666',
            value: isDark ? '#eee' : '#333',
            divider: isDark ? '#444' : '#eee',
            btnBg: isDark ? '#3a3a3a' : '#f8f9fa',
            btnBorder: isDark ? '#555' : '#c2c8cc',
            btnTextBlue: isDark ? '#5ab0ff' : '#1f73b7',
            btnTextGreen: isDark ? '#5cb85c' : '#198754'
        };
    }

    // ==========================================
    // PARTE 1: LÓGICA NO ZENDESK
    // ==========================================
    if (window.location.hostname.includes(URL_ZENDESK)) {

        function extrairDadosDaConexao(idConexao, contentDiv, theme) {
            const urlCust = `https://plataforma.sejaamigo.com.br/pt/network-documentation/${idConexao}/cpe-customer-info/connection`;
            const urlEq = `https://plataforma.sejaamigo.com.br/pt/network-documentation/${idConexao}/cpe-equipment-info/connection`;
            const urlView = `https://plataforma.sejaamigo.com.br/pt/network-documentation/connection/${idConexao}/view`;
            const urlEdit = `https://plataforma.sejaamigo.com.br/pt/network-documentation/connection/${idConexao}/edit`;

            Promise.all([
                gmFetch(urlCust).catch(() => ""),
                gmFetch(urlEq).catch(() => ""),
                gmFetch(urlView).catch(() => ""),
                gmFetch(urlEdit).catch(() => "")
            ]).then(([custResp, eqResp, viewResp, editResp]) => {

                let userEq = "N/A", passEq = "N/A", limiteStr = "N/A", uptimeStr = "N/A";
                let ipAtual = "N/A", macAddress = "N/A", statusConexao = null;
                let splitterStr = "N/A", splitterId = null;

                // --- 1. LEITURA DE EQUIPAMENTO ---
                let eqIsJson = false;
                let eqData = null;
                try {
                    eqData = JSON.parse(eqResp);
                    if (eqData.equipmentUser !== undefined || eqData.currentIp !== undefined) eqIsJson = true;
                } catch(e) {}

                if (eqIsJson) {
                    if (eqData.equipmentUser) userEq = eqData.equipmentUser;
                    if (eqData.equipmentPassword) passEq = eqData.equipmentPassword;
                    if (eqData.currentIp) ipAtual = eqData.currentIp;
                    if (eqData.macAddress) macAddress = eqData.macAddress;

                    let limUp = eqData.uploadLimit || "0";
                    let limDown = eqData.downloadLimit || "0";
                    if (limUp !== "0" || limDown !== "0") limiteStr = `${limDown}↓ / ${limUp}↑`;

                    let rawUp = eqData.conectionUptime;
                    if (rawUp) {
                        const tm = rawUp.match(/(?:(\d+)\s*days?,?\s*)?(\d+):(\d{2}):(\d{2})/i);
                        if (tm) {
                            let d = (tm[1] ? parseInt(tm[1],10) : 0) + Math.floor(parseInt(tm[2],10)/24);
                            let h = parseInt(tm[2],10)%24;
                            uptimeStr = `${d}d ${h}h${tm[3]}m${tm[4]}s`;
                        } else uptimeStr = rawUp;
                    }
                } else {
                    let eHtml = eqResp;
                    if (eqData && eqData.html) eHtml = eqData.html;
                    else if (eqData && eqData.data) eHtml = eqData.data;

                    eHtml = eHtml.replace(/\\u([\d\w]{4})/gi, (m, g) => String.fromCharCode(parseInt(g, 16))).replace(/\\"/g, '"').replace(/\\\//g, '/');

                    const docEq = new DOMParser().parseFromString(eHtml, "text/html");
                    let getText = (sel) => { let e=docEq.querySelector(sel); return e?e.textContent.trim():""; };

                    let u = getText('#cpe-equipment-user'); if(u) userEq = u;
                    let p = getText('#cpe-equipment-password'); if(p) passEq = p;
                    let ip = getText('#cpe-equipment-ip'); if(ip) ipAtual = ip;
                    let mac = getText('#cpe-equipment-macaddress'); if(mac) macAddress = mac;

                    let txt = docEq.body.textContent;
                    let mUp = txt.match(/Limite UPLOAD:\s*(\d+)/i);
                    let mDown = txt.match(/Limite DOWNLOAD:\s*(\d+)/i);
                    if (mUp || mDown) limiteStr = `${mDown?mDown[1]:"0"}↓ / ${mUp?mUp[1]:"0"}↑`;

                    let rawUp = getText('#cpe-equipment-uptime') || (txt.match(/Uptime da conex[ãa]o:\s*([\d: days,]+)/i)||[])[1];
                    if (rawUp) {
                        const tm = rawUp.match(/(?:(\d+)\s*days?,?\s*)?(\d+):(\d{2}):(\d{2})/i);
                        if (tm) {
                            let d = (tm[1] ? parseInt(tm[1],10) : 0) + Math.floor(parseInt(tm[2],10)/24);
                            let h = parseInt(tm[2],10)%24;
                            uptimeStr = `${d}d ${h}h${tm[3]}m${tm[4]}s`;
                        } else uptimeStr = rawUp;
                    }
                }

                if (ipAtual === "N/A" || !ipAtual){ let m = eqResp.match(/([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)/); if(m) ipAtual = m[1]; }
                if (macAddress === "N/A" || !macAddress){ let m = eqResp.match(/([0-9a-fA-F]{2}[:.-][0-9a-fA-F]{2}[:.-][0-9a-fA-F]{2}[:.-][0-9a-fA-F]{2}[:.-][0-9a-fA-F]{2}[:.-][0-9a-fA-F]{2})/i); if(m) macAddress = m[1]; }

                // --- 2. LEITURA DE STATUS DO CLIENTE ---
                let cHtml = custResp;
                try {
                    let cj = JSON.parse(custResp);
                    if(cj.connectionStatus) statusConexao = cj.connectionStatus;
                    cHtml = cj.html || cj.data || custResp;
                } catch(e){}

                if (!statusConexao) {
                    let m = cHtml.match(/(Online|Offline|Ativo|Inativo)/i);
                    if (m) statusConexao = m[1];
                }

                if (statusConexao) statusConexao = statusConexao.replace(/[^a-zA-Z]/g, '').trim();
                if (!statusConexao || statusConexao === "Normal" || statusConexao === "") {
                    statusConexao = (ipAtual !== "N/A" && ipAtual !== "") ? "Online" : "Desconhecido";
                }

                // --- 3. CAÇADOR DE SPLITTER E SEU ID SECRETO ---
                let comboResp = viewResp + "\n" + editResp;

                // Captura do JS: var newOption = new Option('CTO-AMA-3580...', '53696', false, false);
                let optRegex = /new\s+Option\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"](\d+)['"]/gi;
                let match;
                while ((match = optRegex.exec(comboResp)) !== null) {
                    let txt = match[1].trim();
                    if (/^(?:CTO|CEO|SPL|CDO|NAP)[-_]/i.test(txt)) {
                        splitterStr = txt;
                        splitterId = match[2].trim();
                        break;
                    }
                }

                if (splitterStr === "N/A" || !splitterId) {
                    let htmlOptRegex = /<option[^>]*value=["'](\d+)["'][^>]*>([^<]+)<\/option>/gi;
                    while ((match = htmlOptRegex.exec(comboResp)) !== null) {
                        let txt = match[2].trim();
                        if (/^(?:CTO|CEO|SPL|CDO|NAP)[-_]/i.test(txt)) {
                            if (match[0].includes('selected')) {
                                splitterId = match[1].trim();
                                splitterStr = txt;
                                break;
                            }
                        }
                    }
                }

                exibirResultado(contentDiv, statusConexao, ipAtual, macAddress, userEq, passEq, limiteStr, uptimeStr, splitterStr, splitterId, theme);
            }).catch(() => {
                contentDiv.innerHTML = `<div style="color: #dc3545;">❌ Erro ao acessar os painéis da Amigo.</div>`;
            });
        }

        function exibirResultado(contentDiv, statusConexao, ipAtual, macAddress, userEq, passEq, limiteStr, uptimeStr, splitterStr, splitterId, theme) {
            const isOnline = statusConexao.toLowerCase().includes('online') || statusConexao.toLowerCase().includes('ativo');
            const corStatus = isOnline ? '#198754' : '#dc3545';
            const icone = isOnline ? '🟢' : '🔴';
            const balaoContainer = contentDiv.parentElement;

            contentDiv.innerHTML = `
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px;">
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Status</span><br>
                        <span style="color: ${corStatus}; font-weight: bold; font-size: 13px;">${icone} ${statusConexao}</span>
                    </div>
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">IP Atual</span><br>
                        <span style="color: ${theme.value}; font-family: monospace; font-size: 12px; font-weight: bold;">${ipAtual}</span>
                    </div>
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Uptime</span><br>
                        <span style="color: ${theme.value}; font-family: monospace; font-size: 11px; font-weight: bold;">${uptimeStr}</span>
                    </div>
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Limite (MB)</span><br>
                        <span style="color: ${theme.value}; font-family: monospace; font-size: 11px; font-weight: bold;">${limiteStr}</span>
                    </div>
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Usuário Equip.</span><br>
                        <span style="color: ${theme.value}; font-family: monospace; font-size: 11px; font-weight: bold;">${userEq}</span>
                    </div>
                    <div>
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Senha Equip.</span><br>
                        <span style="color: ${theme.value}; font-family: monospace; font-size: 11px; font-weight: bold;">${passEq}</span>
                    </div>

                    <div style="grid-column: span 2; border-top: 1px solid ${theme.divider}; padding-top: 8px; margin-top: 2px;">
                        <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">Ponto de Acesso (Splitter)</span><br>
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px; margin-top: 2px;">
                            <span style="color: ${theme.value}; font-family: monospace; font-size: 11px; font-weight: bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 170px;" title="${splitterStr}">${splitterStr}</span>
                            ${(splitterStr !== "N/A" && splitterId) ? `<button id="btn-massiva" style="padding: 3px 6px; font-size: 10px; background: ${theme.btnBg}; border: 1px solid ${theme.btnBorder}; color: ${theme.btnTextBlue}; border-radius: 4px; cursor: pointer; font-weight: bold; flex-shrink: 0;">🔍 Verificar</button>` : ''}
                        </div>
                        <div id="box-massiva" style="display: none; margin-top: 8px; max-height: 200px; overflow-y: auto; overflow-x: hidden; font-size: 10px;"></div>
                    </div>
                </div>
                <div style="border-top: 1px solid ${theme.divider}; padding-top: 8px;">
                    <span style="color: ${theme.label}; font-size: 10px; text-transform: uppercase; font-weight: bold;">MAC Address</span><br>
                    <span id="mac-text" style="color: ${theme.value}; font-family: monospace; font-size: 12px; font-weight: bold; cursor: pointer;" title="Clique para copiar">${macAddress} 📋</span><br>
                    <span id="mac-vendor" style="color: #0a7; font-size: 11px; font-weight: bold; margin-top: 4px; display: inline-block;">⏳ Buscando fabricante...</span>
                </div>
            `;

            // Copiar MAC
            const macSpan = contentDiv.querySelector('#mac-text');
            if (macSpan && macAddress !== 'N/A') {
                macSpan.addEventListener('click', () => {
                    navigator.clipboard.writeText(macAddress);
                    const originalText = macSpan.innerHTML;
                    macSpan.innerHTML = `${macAddress} Copiado! ✅`;
                    setTimeout(() => { macSpan.innerHTML = originalText; }, 1500);
                });
            }

            // Vendor MAC
            const vendorSpan = contentDiv.querySelector('#mac-vendor');
            if (macAddress && macAddress !== 'N/A') {
                buscarFabricante(macAddress).then(vendor => {
                    if (vendorSpan) {
                        if (vendor === 'Erro' || vendor === 'Desconhecido') {
                            vendorSpan.style.color = theme.label;
                            vendorSpan.textContent = `Fabricante: Desconhecido`;
                        } else {
                            vendorSpan.textContent = `🏭 Fabricante: ${vendor}`;
                        }
                    }
                });
            } else {
                if (vendorSpan) vendorSpan.style.display = 'none';
            }

            // Ação Verificar Massiva com Expansão do Balão
            const btnMassiva = contentDiv.querySelector('#btn-massiva');
            const boxMassiva = contentDiv.querySelector('#box-massiva');

            if (btnMassiva && boxMassiva) {
                btnMassiva.addEventListener('click', () => {
                    if (boxMassiva.style.display === 'block') {
                        boxMassiva.style.display = 'none';
                        if(balaoContainer) balaoContainer.style.width = '280px';
                        return;
                    }

                    boxMassiva.style.display = 'block';
                    if(balaoContainer) balaoContainer.style.width = '420px';
                    boxMassiva.innerHTML = `<div style="text-align: center; padding: 10px; color: ${theme.btnTextBlue};">⏳ Verificando clientes do Splitter...</div>`;

                    const payload = `filters[splitter]=${encodeURIComponent(splitterId)}&pagination[pageNumber]=1&pagination[pageSize]=50`;

                    gmFetch('https://plataforma.sejaamigo.com.br/pt/network-documentation/connection/json', 'POST', payload, {
                        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                        "Accept": "application/json, text/javascript, */*; q=0.01",
                        "X-Requested-With": "XMLHttpRequest"
                    }).then(res => {
                        try {
                            const json = JSON.parse(res);
                            const lista = json.data || json.items || json.rows || (Array.isArray(json) ? json : []);

                            if (lista.length === 0) {
                                boxMassiva.innerHTML = `<div style="text-align: center; padding: 10px; color: ${theme.label};">Nenhum cliente retornado para este Splitter.</div>`;
                                return;
                            }

                            // Tabela sem a coluna "Usuário"
                            let htmlTabela = `
                                <table style="width: 100%; border-collapse: collapse; text-align: left; margin-top: 4px;">
                                    <thead>
                                        <tr style="border-bottom: 1px solid ${theme.divider}; color: ${theme.label}; font-size: 10px; text-transform: uppercase;">
                                            <th style="padding: 4px 2px;">Nome</th>
                                            <th style="padding: 4px 2px;">Etiqueta</th>
                                            <th style="padding: 4px 2px;">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                            `;

                            lista.forEach(item => {
                                let n = "-", e = "-", s = "-";

                                if (Array.isArray(item)) {
                                    n = item[3] || "-"; e = item[5] || "-"; s = item[7] || "-";
                                    const limpa = (str) => str ? String(str).replace(/<[^>]+>/g, '').trim() : "-";
                                    n = limpa(n); e = limpa(e); s = limpa(s);
                                } else {
                                    n = item.personName || item.nome || item.name || item.customerName || item.cliente || "-";
                                    e = item.serviceTag || item.etiqueta || item.tag || "-";
                                    s = item.status || (item.enabled !== undefined ? (item.enabled ? "Normal" : "Bloqueado") : item.connectionStatus || item.ativo || "-");
                                }

                                let corS = s.toLowerCase() === 'normal' || s.toLowerCase() === 'ativo' || s.toLowerCase().includes('online') ? '#198754' : '#dc3545';

                                htmlTabela += `
                                    <tr style="border-bottom: 1px solid ${theme.divider}; color: ${theme.value}; font-size: 11px;">
                                        <td style="padding: 4px 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 140px;" title="${n}">${n}</td>
                                        <td style="padding: 4px 2px; font-family: monospace; font-size: 10px;">${e}</td>
                                        <td style="padding: 4px 2px; color: ${corS}; font-weight: bold;">${s}</td>
                                    </tr>
                                `;
                            });

                            htmlTabela += `</tbody></table>`;
                            boxMassiva.innerHTML = htmlTabela;

                        } catch(err) {
                            gerarErroMassiva(boxMassiva, splitterStr, theme);
                        }
                    }).catch(() => {
                        gerarErroMassiva(boxMassiva, splitterStr, theme);
                    });
                });
            }
        }

        function gerarErroMassiva(box, splitter, theme) {
            box.innerHTML = `
                <div style="text-align: center; padding: 10px; color: ${theme.label};">
                    ⚠️ Busca bloqueada pela plataforma.<br>
                    <a id="link-busca-adv" style="color: ${theme.btnTextBlue}; text-decoration: underline; cursor: pointer; display: inline-block; margin-top: 5px;">Copiar Splitter e Buscar Manual</a>
                </div>
            `;
            const link = box.querySelector('#link-busca-adv');
            if (link) {
                link.addEventListener('click', () => {
                    navigator.clipboard.writeText(splitter);
                    window.open('https://plataforma.sejaamigo.com.br/pt/network-documentation/connection', '_blank');
                });
            }
        }

        function buscarIdAmigo(etiqueta, contentDiv, theme) {
            const urlPesquisa = 'https://plataforma.sejaamigo.com.br/pt/network-documentation/connection/json';
            const payload = `filters[serviceTag]=${encodeURIComponent(etiqueta)}&pagination[pageNumber]=1&pagination[pageSize]=25`;

            gmFetch(urlPesquisa, "POST", payload, {
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "Accept": "application/json, text/javascript, */*; q=0.01",
                "X-Requested-With": "XMLHttpRequest"
            }).then(respostaTexto => {
                let idEncontrado = null;
                try {
                    const json = JSON.parse(respostaTexto);
                    const lista = json.data || json.items || json.rows || (Array.isArray(json) ? json : null);

                    // LÓGICA DE CORRESPONDÊNCIA EXATA DA ETIQUETA
                    if (lista && lista.length > 0) {
                        const etiquetaBuscada = etiqueta.trim().toLowerCase();

                        let itemExato = lista.find(item => {
                            let tagItem = item.serviceTag || item.etiqueta || item.tag || "";
                            if (!tagItem && Array.isArray(item)) tagItem = item[5] || ""; // Caso seja array cru
                            let cleanTagItem = String(tagItem).replace(/<[^>]+>/g, '').trim().toLowerCase();
                            return cleanTagItem === etiquetaBuscada;
                        });

                        // Se encontrou a exata usa ela. Caso contrário, usa a primeira como segurança.
                        let alvo = itemExato ? itemExato : lista[0];
                        idEncontrado = alvo.id || (Array.isArray(alvo) ? alvo[0] : null);
                    }
                } catch (e) {}

                if (!idEncontrado) {
                    const matchHtmlLink = respostaTexto.match(/network-documentation(?:\/connection)?\/(\d+)/i);
                    const matchId = respostaTexto.match(/['"]?id['"]?\s*:\s*['"]?(\d+)['"]?/i);
                    if (matchHtmlLink && matchHtmlLink[1]) idEncontrado = matchHtmlLink[1];
                    else if (matchId && matchId[1]) idEncontrado = matchId[1];
                }

                if (idEncontrado) extrairDadosDaConexao(idEncontrado, contentDiv, theme);
                else contentDiv.innerHTML = `<div style="color: #dc3545;">❌ Cliente não encontrado.<br>Verifique a Etiqueta.</div>`;
            }).catch(err => {
                if (err === 'LOGIN_REQUIRED') {
                    contentDiv.innerHTML = `<div style="color: #856404; background: #fff3cd; padding: 8px; border-radius: 4px;">⚠️ <strong>Acesso Negado:</strong><br>Você precisa estar logado na Plataforma Amigo.</div>`;
                } else {
                    contentDiv.innerHTML = `<div style="color: #dc3545;">❌ Falha de comunicação com a API Amigo.</div>`;
                }
            });
        }

        function injetarInterfaceZendesk() {
            const labels = Array.from(document.querySelectorAll('label'));
            const etiquetaLabels = labels.filter(l => l.textContent.includes('Etiqueta do cliente'));

            etiquetaLabels.forEach(etiquetaLabel => {
                const wrapper = etiquetaLabel.parentElement;
                if (!wrapper) return;

                if (wrapper.dataset.botoesAmigoInjetados === 'true') return;
                wrapper.dataset.botoesAmigoInjetados = 'true';

                wrapper.style.position = 'relative';
                wrapper.style.zIndex = '9999';

                const inputEtiqueta = wrapper.querySelector('input');
                if (!inputEtiqueta) return;

                const theme = getThemeColors(wrapper);

                const containerBotoes = document.createElement('div');
                containerBotoes.className = 'botoes-amigo-box';
                containerBotoes.style.marginTop = '6px';
                containerBotoes.style.display = 'flex';
                containerBotoes.style.gap = '8px';
                containerBotoes.style.flexWrap = 'wrap';
                containerBotoes.style.width = '100%';
                containerBotoes.style.position = 'relative';

                const btnConsulta = document.createElement('button');
                btnConsulta.type = 'button';
                btnConsulta.innerHTML = '🔍 Consultar Status';
                btnConsulta.style.padding = '4px 8px';
                btnConsulta.style.fontSize = '12px';
                btnConsulta.style.border = `1px solid ${theme.btnBorder}`;
                btnConsulta.style.backgroundColor = theme.btnBg;
                btnConsulta.style.color = theme.btnTextBlue;
                btnConsulta.style.borderRadius = '4px';
                btnConsulta.style.cursor = 'pointer';

                const btnAutoISP = document.createElement('button');
                btnAutoISP.type = 'button';
                btnAutoISP.innerHTML = 'AutoISP ↗';
                btnAutoISP.style.padding = '4px 8px';
                btnAutoISP.style.fontSize = '12px';
                btnAutoISP.style.border = `1px solid ${theme.btnBorder}`;
                btnAutoISP.style.backgroundColor = theme.btnBg;
                btnAutoISP.style.color = theme.btnTextGreen;
                btnAutoISP.style.borderRadius = '4px';
                btnAutoISP.style.cursor = 'pointer';

                containerBotoes.appendChild(btnConsulta);
                containerBotoes.appendChild(btnAutoISP);

                const balao = document.createElement('div');
                balao.style.display = 'none';
                balao.style.position = 'absolute';
                balao.style.top = '100%';
                balao.style.left = '0';
                balao.style.marginTop = '6px';
                balao.style.width = '280px';
                balao.style.transition = 'width 0.3s ease';
                balao.style.backgroundColor = theme.bg;
                balao.style.border = `1px solid ${theme.border}`;
                balao.style.borderRadius = '6px';
                balao.style.boxShadow = '0 8px 24px rgba(0,0,0,0.3)';
                balao.style.zIndex = '999999';
                balao.style.padding = '12px';
                balao.style.fontFamily = 'system-ui, sans-serif';

                const balaoHeader = document.createElement('div');
                balaoHeader.style.display = 'flex';
                // AJUSTE AQUI: O botão de fechar foi para a esquerda para não sumir no overflow
                balaoHeader.style.justifyContent = 'flex-start';
                balaoHeader.style.gap = '10px';
                balaoHeader.style.alignItems = 'center';
                balaoHeader.style.borderBottom = `1px solid ${theme.divider}`;
                balaoHeader.style.paddingBottom = '6px';
                balaoHeader.style.marginBottom = '10px';

                const btnFechar = document.createElement('span');
                btnFechar.innerHTML = '&times;';
                btnFechar.style.cursor = 'pointer';
                btnFechar.style.fontSize = '18px';
                btnFechar.style.color = '#fff';
                btnFechar.style.backgroundColor = '#dc3545';
                btnFechar.style.width = '22px';
                btnFechar.style.height = '22px';
                btnFechar.style.borderRadius = '50%';
                btnFechar.style.display = 'flex';
                btnFechar.style.alignItems = 'center';
                btnFechar.style.justifyContent = 'center';
                btnFechar.style.fontWeight = 'bold';
                btnFechar.style.lineHeight = '1';
                btnFechar.title = "Fechar Balão";
                btnFechar.onclick = () => {
                    balao.style.display = 'none';
                    balao.style.width = '280px';
                };

                const titleSpan = document.createElement('strong');
                titleSpan.style.fontSize = '13px';
                titleSpan.style.color = theme.title;
                titleSpan.innerText = 'Info Conexão Amigo';

                balaoHeader.appendChild(btnFechar);
                balaoHeader.appendChild(titleSpan);
                balao.appendChild(balaoHeader);

                const contentDiv = document.createElement('div');
                contentDiv.style.fontSize = '13px';
                balao.appendChild(contentDiv);

                containerBotoes.appendChild(balao);
                inputEtiqueta.insertAdjacentElement('afterend', containerBotoes);

                btnAutoISP.addEventListener('click', (e) => {
                    e.preventDefault();
                    const termoBusca = inputEtiqueta.value.trim();
                    if (!termoBusca) { alert('Campo vazio!'); return; }
                    GM_setValue('etiquetaAutoISP', termoBusca);
                    window.open('https://autoisp.brasiltecpar.com.br/subscribers', '_blank');
                });

                btnConsulta.addEventListener('click', (e) => {
                    e.preventDefault();
                    const etiqueta = inputEtiqueta.value.trim();
                    if (!etiqueta) { alert('Preencha a Etiqueta primeiro!'); return; }
                    if (balao.style.display === 'block') {
                        balao.style.display = 'none';
                        balao.style.width = '280px';
                        return;
                    }
                    balao.style.width = '280px';
                    balao.style.display = 'block';
                    contentDiv.innerHTML = `<div style="color: ${theme.btnTextBlue}; text-align: center; padding: 10px 0;">⏳ Buscando dados...</div>`;
                    buscarIdAmigo(etiqueta, contentDiv, theme);
                });
            });
        }

        const observer = new MutationObserver(() => { setTimeout(injetarInterfaceZendesk, 800); });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    // ==========================================
    // PARTE 2: LÓGICA NA PLATAFORMA AMIGO E AUTOISP
    // ==========================================
    if (window.location.hostname.includes(URL_AMIGO)) {
        function inserirBotaoAmigo() {
            const tabela = document.querySelector('table');
            if (!tabela) return;
            const cabecalhos = Array.from(tabela.querySelectorAll('thead th'));
            const linhasTabela = tabela.querySelectorAll('tbody tr');
            if (linhasTabela.length === 0 || cabecalhos.length === 0) return;

            let indiceEtiqueta = cabecalhos.findIndex(th => th.textContent.trim().toLowerCase() === 'etiqueta');
            if (indiceEtiqueta === -1) indiceEtiqueta = cabecalhos.findIndex(th => th.textContent.trim().toLowerCase() === 'usuário ipoe');
            if (indiceEtiqueta === -1) return;

            linhasTabela.forEach(linha => {
                if (linha.querySelector('.btn-autoisp')) return;
                const celulas = linha.querySelectorAll('td');
                if (celulas.length <= indiceEtiqueta) return;
                const termoBusca = celulas[indiceEtiqueta].textContent.trim();
                if (!termoBusca) return;

                const btn = document.createElement('a');
                btn.className = 'btn-autoisp btn btn-sm btn-success';
                btn.style.marginLeft = '8px';
                btn.style.cursor = 'pointer';
                btn.innerHTML = 'AutoISP <i class="fa fa-external-link"></i>';

                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    GM_setValue('etiquetaAutoISP', termoBusca);
                    window.open('https://autoisp.brasiltecpar.com.br/subscribers', '_blank');
                });

                const ultimaCelula = celulas[celulas.length - 1];
                if (ultimaCelula) {
                    ultimaCelula.style.display = 'flex';
                    ultimaCelula.style.alignItems = 'center';
                    ultimaCelula.appendChild(btn);
                }
            });
        }
        const observerAmigo = new MutationObserver(() => { setTimeout(inserirBotaoAmigo, 150); });
        observerAmigo.observe(document.body, { childList: true, subtree: true });
    }

    if (window.location.hostname.includes(URL_AUTOISP)) {
        const etiquetaSalva = GM_getValue('etiquetaAutoISP', '');

        if (etiquetaSalva) {
            function estaProcessando() {
                const elementos = document.querySelectorAll('*');
                for (let el of elementos) {
                    if (el.textContent === 'Processando...' || el.textContent === 'Processing...') {
                        const estilo = window.getComputedStyle(el);
                        if (estilo.display !== 'none' && estilo.visibility !== 'hidden' && estilo.opacity !== '0') return true;
                    }
                }
                return false;
            }

            const tentarPreencher = setInterval(() => {
                const xpathInput = '//*[@id="subscriber_index_table"]/thead/tr[1]/th[1]/input';
                const inputCampo = document.evaluate(xpathInput, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;

                if (inputCampo) {
                    if (estaProcessando()) return;
                    clearInterval(tentarPreencher);

                    inputCampo.value = etiquetaSalva;
                    inputCampo.dispatchEvent(new Event('input', { bubbles: true }));
                    inputCampo.dispatchEvent(new Event('change', { bubbles: true }));
                    inputCampo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));

                    GM_setValue('etiquetaAutoISP', '');
                }
            }, 100);

            setTimeout(() => { clearInterval(tentarPreencher); GM_setValue('etiquetaAutoISP', ''); }, 15000);
        }
    }
})();
