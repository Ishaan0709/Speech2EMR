// WebSocket connection for real-time form updates
let formWS = null;
let currentRecordId = null;

// Track locked fields - these won't be updated by AI
const lockedFields = new Set();

// Get base API URL (works on any domain)
function getApiUrl(path) {
    const base = window.location.origin || 'http://localhost:8001';
    return `${base}${path}`;
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', () => {
    connectWebSocket();
    setupEventListeners();
    addLockButtons();
    syncSectionHeights();
});

// Sync transcript/suggestions height to match form height
function syncSectionHeights() {
    const formSection = document.querySelector('.form-section');
    const transcriptSection = document.querySelector('.transcript-section');
    const suggestionsSection = document.querySelector('.suggestions-section');
    
    if (formSection && transcriptSection) {
        const formHeight = formSection.offsetHeight;
        transcriptSection.style.height = formHeight + 'px';
        if (suggestionsSection) {
            suggestionsSection.style.height = formHeight + 'px';
        }
    }
}

// Re-sync on window resize
window.addEventListener('resize', syncSectionHeights);

// Add lock buttons to all form fields
function addLockButtons() {
    const formGroups = document.querySelectorAll('.form-group');
    
    formGroups.forEach(group => {
        const input = group.querySelector('input, textarea');
        if (!input || !input.id) return;
        
        const fieldId = input.id;
        
        // Create lock button
        const lockBtn = document.createElement('button');
        lockBtn.type = 'button';
        lockBtn.className = 'lock-btn';
        lockBtn.innerHTML = '🔓';
        lockBtn.title = 'Click to lock this field (prevents AI changes)';
        lockBtn.setAttribute('data-field', fieldId);
        
        lockBtn.addEventListener('click', () => {
            toggleFieldLock(fieldId, lockBtn, group);
        });
        
        group.appendChild(lockBtn);
    });
}

// Toggle lock state for a field
function toggleFieldLock(fieldId, lockBtn, formGroup) {
    if (lockedFields.has(fieldId)) {
        // Unlock
        lockedFields.delete(fieldId);
        lockBtn.innerHTML = '🔓';
        lockBtn.classList.remove('locked');
        lockBtn.title = 'Click to lock this field (prevents AI changes)';
        formGroup.classList.remove('locked');
        
        // Re-enable the input
        const input = formGroup.querySelector('input, textarea');
        if (input) {
            input.readOnly = false;
        }
        
        showToast(`${fieldId.replace(/_/g, ' ')} unlocked`, 'success');
    } else {
        // Lock
        lockedFields.add(fieldId);
        lockBtn.innerHTML = '🔒';
        lockBtn.classList.add('locked');
        lockBtn.title = 'Field locked - AI cannot change this value';
        formGroup.classList.add('locked');
        
        // Make the input read-only but still visible
        const input = formGroup.querySelector('input, textarea');
        if (input) {
            input.readOnly = true;
        }
        
        showToast(`${fieldId.replace(/_/g, ' ')} locked ✓`, 'success');
    }
}

// Check if a field is locked
function isFieldLocked(fieldId) {
    return lockedFields.has(fieldId);
}

function connectWebSocket() {
    // Use relative WebSocket URL - works on any domain
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host || 'localhost:8001';
    const wsUrl = `${protocol}//${host}/ws/form`;
    
    try {
        formWS = new WebSocket(wsUrl);
        
        formWS.onopen = () => {
            updateConnectionStatus(true);
            showToast('Connected to server', 'success');
        };
        
        formWS.onmessage = (event) => {
            const data = JSON.parse(event.data);
            handleWebSocketMessage(data);
        };
        
        formWS.onerror = (error) => {
            console.error('WebSocket error:', error);
            updateConnectionStatus(false);
        };
        
        formWS.onclose = () => {
            updateConnectionStatus(false);
            showToast('Disconnected from server', 'error');
            // Attempt to reconnect after 3 seconds
            setTimeout(connectWebSocket, 3000);
        };
    } catch (error) {
        console.error('Failed to connect WebSocket:', error);
        updateConnectionStatus(false);
    }
}

function updateConnectionStatus(connected) {
    const statusDot = document.getElementById('connectionStatus');
    const statusText = document.getElementById('connectionText');
    
    if (connected) {
        statusDot.classList.remove('disconnected');
        statusDot.classList.add('connected');
        statusText.textContent = 'Connected';
    } else {
        statusDot.classList.remove('connected');
        statusDot.classList.add('disconnected');
        statusText.textContent = 'Disconnected';
    }
}

function handleWebSocketMessage(data) {
    if (data.type === 'ping') {
        // Reply to keep-alive ping
        if (formWS && formWS.readyState === WebSocket.OPEN) {
            formWS.send(JSON.stringify({ type: 'pong' }));
        }
        return;
    }
    console.log('[WS] Received:', data.type, data);
    if (data.type === 'form_state') {
        // Initial form state received
        populateForm(data.form);
        populateTranscript(data.conversation || []);
    } else if (data.type === 'field_update') {
        // Field update received
        console.log('[WS] field_update:', data.field, '=', data.value, 'conf:', data.confidence, 'action:', data.action);
        handleFieldUpdate(data);
    } else if (data.type === 'form_update') {
        // Batch field update — process each field
        if (data.fields) {
            for (const [field, info] of Object.entries(data.fields)) {
                console.log('[WS] form_update field:', field, '=', info.value, 'conf:', info.confidence, 'action:', info.action);
                handleFieldUpdate({ field, ...info });
            }
        }
    } else if (data.type === 'transcript_update') {
        // New transcript entry
        addTranscriptEntry(data.entry);
    } else if (data.type === 'form_reset') {
        // Server triggered reset (e.g., from another client)
        resetLocalForm();
        showToast('Consultation reset by server', 'success');
    } else if (data.type === 'speaker_corrected') {
        // Sync speaker correction from another client
        updateTranscriptSpeaker(data.t_start, data.text, data.new_speaker);
    }
}

// Update transcript entry when speaker is corrected (sync across clients)
function updateTranscriptSpeaker(tStart, text, newSpeaker) {
    const entries = document.querySelectorAll('.transcript-entry');
    for (const entry of entries) {
        if (Math.abs(parseFloat(entry.dataset.tStart) - tStart) < 0.5 && entry.dataset.text === text) {
            entry.dataset.speaker = newSpeaker;
            entry.className = `transcript-entry ${newSpeaker}`;
            entry.querySelector('.transcript-speaker').textContent = newSpeaker.toUpperCase();
            break;
        }
    }
}

function resetLocalForm() {
    // Reset local state
    currentRecordId = null;
    
    // Clear all form fields
    const form = document.getElementById('consultationForm');
    form.reset();
    
    // Clear all field indicators
    document.querySelectorAll('.field-indicator').forEach(indicator => {
        indicator.className = 'field-indicator';
    });
    
    // Unlock all locked fields
    lockedFields.clear();
    document.querySelectorAll('.form-group.locked').forEach(group => {
        group.classList.remove('locked');
        const input = group.querySelector('input, textarea');
        if (input) input.readOnly = false;
    });
    document.querySelectorAll('.lock-btn.locked').forEach(btn => {
        btn.classList.remove('locked');
        btn.innerHTML = '🔓';
        btn.title = 'Click to lock this field (prevents AI changes)';
    });
    
    // Clear transcript
    const transcriptContainer = document.getElementById('transcriptContainer');
    transcriptContainer.innerHTML = '<div class="transcript-placeholder">Waiting for conversation...</div>';
    
    // Clear suggestions
    const suggestionsContainer = document.getElementById('suggestionsContainer');
    suggestionsContainer.innerHTML = '<div class="suggestions-placeholder">No suggestions yet</div>';
}

function handleFieldUpdate(update) {
    const { field, value, confidence, action } = update;
    const fieldElement = document.getElementById(field);
    const indicator = document.getElementById(`indicator_${field}`);
    
    if (!fieldElement) {
        console.warn(`[FORM] Field element not found for id="${field}". Available fields:`, 
            Array.from(document.querySelectorAll('input, textarea')).map(el => el.id));
        return;
    }
    
    // Check if field is locked - skip update if locked
    if (isFieldLocked(field)) {
        console.log(`[FORM] Skipping update for LOCKED field: ${field}`);
        return;
    }
    
    console.log(`[FORM] Updating ${field} = "${value}" (conf: ${confidence}, action: ${action})`);
    
    // Multi-value fields that should append with bullets
    const multiValueFields = ["tried_earlier", "current_symptoms", "chronic_conditions", "current_medications"];
    const isMultiValue = multiValueFields.includes(field);
    
    // AUTO-ACCEPT if confidence >= 60%
    if (confidence >= 0.6) {
        if (isMultiValue) {
            // For multi-value fields, append with bullet if not already present
            const currentValue = fieldElement.value.trim();
            const valueToAdd = value.trim();
            
            // Check if value already exists
            const existingItems = currentValue.split('\n').map(v => v.replace(/^•\s*/, '').trim());
            if (!existingItems.includes(valueToAdd)) {
                // Append new value with bullet
                const newValue = currentValue 
                    ? `${currentValue}\n• ${valueToAdd}`
                    : `• ${valueToAdd}`;
                fieldElement.value = newValue;
                showToast(`Added to ${field}: ${valueToAdd} (${(confidence * 100).toFixed(0)}%)`, 'success');
            }
        } else {
            // Single-value field: replace
            fieldElement.value = value;
            showToast(`Auto-filled: ${field} (${(confidence * 100).toFixed(0)}%)`, 'success');
        }
        
        if (indicator) {
            indicator.className = 'field-indicator auto-fill highlight';
        }
        
        // Remove highlight after animation
        setTimeout(() => {
            if (indicator) {
                indicator.classList.remove('highlight');
            }
        }, 1000);
        return;
    }
    
    // Apply update based on action
    if (action === 'auto_fill') {
        if (isMultiValue) {
            // Append for multi-value fields
            const currentValue = fieldElement.value.trim();
            const existingItems = currentValue.split('\n').map(v => v.replace(/^•\s*/, '').trim());
            if (!existingItems.includes(value.trim())) {
                fieldElement.value = currentValue 
                    ? `${currentValue}\n• ${value.trim()}`
                    : `• ${value.trim()}`;
            }
        } else {
            fieldElement.value = value;
        }
        if (indicator) {
            indicator.className = 'field-indicator auto-fill highlight';
        }
        showToast(`Auto-filled: ${field}`, 'success');
    } else if (action === 'suggestion') {
        // Show as suggestion
        addSuggestion(field, value, confidence);
        if (indicator) {
            indicator.className = 'field-indicator suggestion';
        }
    } else if (action === 'note') {
        // Add to notes/suggestions with lower priority
        addSuggestion(field, value, confidence);
        if (indicator) {
            indicator.className = 'field-indicator note';
        }
    }
    
    // Remove highlight after animation
    setTimeout(() => {
        if (indicator) {
            indicator.classList.remove('highlight');
        }
    }, 1000);
}

function populateForm(formData) {
    // Multi-value fields that should combine entries with bullets
    const multiValueFields = ["tried_earlier", "current_symptoms", "chronic_conditions", "current_medications"];
    
    // Populate form fields from initial state
    for (const [field, entries] of Object.entries(formData)) {
        const fieldElement = document.getElementById(field);
        if (!fieldElement) continue;
        
        // Skip locked fields
        if (isFieldLocked(field)) continue;
        
        if (Array.isArray(entries) && entries.length > 0) {
            const validEntries = entries.filter(e => typeof e === 'object' && e.value);
            
            if (validEntries.length === 0) continue;
            
            const isMultiValue = multiValueFields.includes(field);
            
            if (isMultiValue) {
                // For multi-value fields, combine all values with bullets
                const allValues = validEntries
                    .filter(e => e.action === 'auto_fill' || e.action === 'manual')
                    .map(e => e.value)
                    .filter((v, i, arr) => arr.indexOf(v) === i); // Remove duplicates
                
                if (allValues.length > 0) {
                    // Combine with bullets, one per line
                    fieldElement.value = allValues.map(v => `• ${v}`).join('\n');
                }
                
                // Add suggestions for non-auto-filled entries
                validEntries
                    .filter(e => e.action !== 'auto_fill' && e.action !== 'manual')
                    .forEach(e => addSuggestion(field, e.value, e.confidence));
            } else {
                // Single-value fields: use the best entry
                const sortedEntries = validEntries.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
                const bestEntry = sortedEntries[0];
                
                if (bestEntry.action === 'auto_fill' || bestEntry.action === 'manual') {
                    fieldElement.value = bestEntry.value;
                } else {
                    addSuggestion(field, bestEntry.value, bestEntry.confidence);
                }
            }
        }
    }
}

function populateTranscript(conversation) {
    const container = document.getElementById('transcriptContainer');
    container.innerHTML = '';
    
    if (conversation.length === 0) {
        container.innerHTML = '<div class="transcript-placeholder">Waiting for conversation...</div>';
        return;
    }
    
    conversation.forEach(entry => {
        addTranscriptEntry(entry);
    });
}

function addTranscriptEntry(entry) {
    const container = document.getElementById('transcriptContainer');
    
    // Remove placeholder if present
    const placeholder = container.querySelector('.transcript-placeholder');
    if (placeholder) {
        placeholder.remove();
    }
    
    const entryDiv = document.createElement('div');
    // Backend sends speaker as 'patient', 'doctor', or 'unknown'
    const isPatient = entry.speaker === 'patient';
    const isDoctor = entry.speaker === 'doctor';
    entryDiv.className = `transcript-entry ${isPatient ? 'patient' : (isDoctor ? 'doctor' : 'unknown')}`;
    
    // Store entry data for speaker swap
    entryDiv.dataset.speaker = entry.speaker;
    entryDiv.dataset.tStart = entry.t_start || 0;
    entryDiv.dataset.text = entry.text;
    
    const speaker = isPatient ? 'PATIENT' : (isDoctor ? 'DOCTOR' : 'UNKNOWN');
    const time = formatTime(entry.t_start || 0);
    
    entryDiv.innerHTML = `
        <div class="transcript-speaker">${speaker}</div>
        <div class="transcript-text">${escapeHtml(entry.text)}</div>
        <div class="transcript-time">${time}</div>
    `;
    
    // Add click handler to swap speaker
    entryDiv.addEventListener('click', () => {
        swapSpeaker(entryDiv);
    });
    
    container.appendChild(entryDiv);
    container.scrollTop = container.scrollHeight;
}

// Swap speaker between doctor and patient
function swapSpeaker(entryDiv) {
    const currentSpeaker = entryDiv.dataset.speaker;
    const tStart = parseFloat(entryDiv.dataset.tStart);
    const text = entryDiv.dataset.text;
    
    // Determine new speaker
    let newSpeaker;
    if (currentSpeaker === 'patient') {
        newSpeaker = 'doctor';
    } else if (currentSpeaker === 'doctor') {
        newSpeaker = 'patient';
    } else {
        newSpeaker = 'patient'; // Default unknown to patient
    }
    
    // Update UI
    entryDiv.dataset.speaker = newSpeaker;
    entryDiv.className = `transcript-entry ${newSpeaker}`;
    entryDiv.querySelector('.transcript-speaker').textContent = newSpeaker.toUpperCase();
    
    // Notify backend
    if (formWS && formWS.readyState === WebSocket.OPEN) {
        formWS.send(JSON.stringify({
            type: 'speaker_correction',
            t_start: tStart,
            text: text,
            old_speaker: currentSpeaker,
            new_speaker: newSpeaker
        }));
    }
    
    showToast(`Changed to ${newSpeaker.toUpperCase()}`, 'success');
}

function addSuggestion(field, value, confidence) {
    const container = document.getElementById('suggestionsContainer');
    
    // Remove placeholder if present
    const placeholder = container.querySelector('.suggestions-placeholder');
    if (placeholder) {
        placeholder.remove();
    }
    
    // Check if suggestion already exists
    const existing = container.querySelector(`[data-field="${field}"][data-value="${escapeHtml(value)}"]`);
    if (existing) return;
    
    const suggestionDiv = document.createElement('div');
    suggestionDiv.className = 'suggestion-item';
    suggestionDiv.setAttribute('data-field', field);
    suggestionDiv.setAttribute('data-value', value);
    
    const fieldLabel = field.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    
    // Store original value in data attribute for proper retrieval
    const escapedValue = escapeHtml(value);
    suggestionDiv.innerHTML = `
        <div class="suggestion-field">${fieldLabel}</div>
        <div class="suggestion-value">${escapedValue}</div>
        <div class="suggestion-meta">Confidence: ${(confidence * 100).toFixed(0)}%</div>
        <div class="suggestion-actions">
            <button class="suggestion-btn accept" data-field="${field}" data-value="${escapedValue.replace(/'/g, "&#39;")}">Accept</button>
            <button class="suggestion-btn reject" data-field="${field}" data-value="${escapedValue.replace(/'/g, "&#39;")}">Reject</button>
        </div>
    `;
    
    // Add event listeners properly (avoid inline onclick issues)
    const acceptBtn = suggestionDiv.querySelector('.accept');
    const rejectBtn = suggestionDiv.querySelector('.reject');
    acceptBtn.addEventListener('click', () => {
        acceptSuggestion(field, value); // Use original unescaped value
    });
    rejectBtn.addEventListener('click', () => {
        rejectSuggestion(field, value); // Use original unescaped value
    });
    
    container.appendChild(suggestionDiv);
    container.scrollTop = container.scrollHeight;
}

function acceptSuggestion(field, value) {
    // Value is already unescaped when passed from event listener
    const fieldElement = document.getElementById(field);
    if (fieldElement) {
        fieldElement.value = value;
        const indicator = document.getElementById(`indicator_${field}`);
        if (indicator) {
            indicator.className = 'field-indicator auto-fill';
        }
    }
    
    // Remove suggestion - find by field and value
    const suggestions = document.querySelectorAll(`[data-field="${field}"]`);
    for (const suggestion of suggestions) {
        const suggestionValue = suggestion.querySelector('.suggestion-value')?.textContent;
        if (suggestionValue === value || suggestionValue === escapeHtml(value)) {
            suggestion.remove();
            break;
        }
    }
    
    // Send manual update to server
    if (formWS && formWS.readyState === WebSocket.OPEN) {
        formWS.send(JSON.stringify({
            type: 'field_manual_update',
            field: field,
            value: value
        }));
    }
    
    // Check if suggestions container is empty
    const container = document.getElementById('suggestionsContainer');
    if (container.children.length === 0) {
        container.innerHTML = '<div class="suggestions-placeholder">No suggestions yet</div>';
    }
    
    showToast(`Accepted suggestion for ${field}`, 'success');
}

function rejectSuggestion(field, value) {
    // Find and remove suggestion
    const suggestions = document.querySelectorAll(`[data-field="${field}"]`);
    for (const suggestion of suggestions) {
        const suggestionValue = suggestion.querySelector('.suggestion-value')?.textContent;
        if (suggestionValue === value || suggestionValue === escapeHtml(value)) {
            suggestion.remove();
            break;
        }
    }
    
    // Check if suggestions container is empty
    const container = document.getElementById('suggestionsContainer');
    if (container.children.length === 0) {
        container.innerHTML = '<div class="suggestions-placeholder">No suggestions yet</div>';
    }
}

function setupEventListeners() {
    // Save button
    document.getElementById('saveBtn').addEventListener('click', saveRecord);
    
    // Export dropdown
    const exportBtn = document.getElementById('exportBtn');
    const exportMenu = document.getElementById('exportMenu');
    
    exportBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        exportMenu.classList.toggle('show');
    });
    
    document.getElementById('exportJson').addEventListener('click', (e) => {
        e.preventDefault();
        exportRecord('json');
        exportMenu.classList.remove('show');
    });
    
    document.getElementById('exportPdf').addEventListener('click', (e) => {
        e.preventDefault();
        exportRecord('pdf');
        exportMenu.classList.remove('show');
    });
    
    // Close export menu when clicking outside
    document.addEventListener('click', () => {
        exportMenu.classList.remove('show');
    });
    
    // New Consultation button
    const newConsultationBtn = document.getElementById('newConsultationBtn');
    const confirmModal = document.getElementById('confirmModal');
    const confirmYes = document.getElementById('confirmYes');
    const confirmNo = document.getElementById('confirmNo');
    
    newConsultationBtn.addEventListener('click', () => {
        confirmModal.style.display = 'flex';
    });
    
    confirmNo.addEventListener('click', () => {
        confirmModal.style.display = 'none';
    });
    
    confirmYes.addEventListener('click', async () => {
        confirmModal.style.display = 'none';
        await startNewConsultation();
    });
    
    // Close modal when clicking outside
    confirmModal.addEventListener('click', (e) => {
        if (e.target === confirmModal) {
            confirmModal.style.display = 'none';
        }
    });
    
    // Close modal with Escape key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && confirmModal.style.display === 'flex') {
            confirmModal.style.display = 'none';
        }
    });
}

async function startNewConsultation() {
    try {
        // Call backend to reset server state
        const response = await fetch(getApiUrl('/api/reset'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });
        
        if (!response.ok) {
            console.warn('Server reset failed, continuing with local reset');
        }
    } catch (error) {
        console.warn('Could not reset server state:', error);
    }
    
    // Reset local form
    resetLocalForm();
    
    showToast('New consultation started', 'success');
}

async function saveRecord() {
    const form = document.getElementById('consultationForm');
    const formData = new FormData(form);
    
    const record = {
        timestamp: new Date().toISOString(),
        fields: {}
    };
    
    // Collect all form field values
    for (const [key, value] of formData.entries()) {
        record.fields[key] = value;
    }
    
    try {
        const response = await fetch(getApiUrl('/api/records'), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(record)
        });
        
        if (response.ok) {
            const result = await response.json();
            currentRecordId = result.record_id;
            showToast('Record saved successfully', 'success');
        } else {
            const error = await response.json();
            showToast(`Error: ${error.detail || 'Failed to save record'}`, 'error');
        }
    } catch (error) {
        console.error('Save error:', error);
        showToast('Failed to save record. Check server connection.', 'error');
    }
}

async function exportRecord(format) {
    if (!currentRecordId) {
        showToast('Please save the record first', 'error');
        return;
    }
    
    try {
        const response = await fetch(getApiUrl(`/api/records/${currentRecordId}/export?format=${format}`));
        
        if (response.ok) {
            if (format === 'json') {
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `consultation_${currentRecordId}.json`;
                a.click();
                window.URL.revokeObjectURL(url);
            } else if (format === 'pdf') {
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `consultation_${currentRecordId}.pdf`;
                a.click();
                window.URL.revokeObjectURL(url);
            }
            showToast(`Exported as ${format.toUpperCase()}`, 'success');
        } else {
            showToast('Failed to export record', 'error');
        }
    } catch (error) {
        console.error('Export error:', error);
        showToast('Failed to export record. Check server connection.', 'error');
    }
}

function showToast(message, type = '') {
    const toast = document.getElementById('messageToast');
    toast.textContent = message;
    toast.className = `toast ${type}`;
    toast.classList.add('show');
    
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function unescapeHtml(html) {
    const div = document.createElement('div');
    div.innerHTML = html;
    return div.textContent || div.innerText || '';
}

// Make functions available globally for onclick handlers
window.acceptSuggestion = acceptSuggestion;
window.rejectSuggestion = rejectSuggestion;