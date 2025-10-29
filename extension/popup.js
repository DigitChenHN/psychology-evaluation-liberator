class PopupController {
  constructor() {
    this.isRecording = false;
    this.isAutoFilling = false;
    this.init();
  }

  init() {
    this.bindElements();
    this.bindEvents();
    this.loadStatistics();
    this.loadLLMConfig();
    this.syncStateFromBackground();
  }

  async syncStateFromBackground() {
    try {
      // 首先检查当前标签页是否是本地文件
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs[0];
      const isLocalFile = currentTab && currentTab.url.startsWith('file://');

      const response = await chrome.runtime.sendMessage({ action: 'getAllStates' });
      if (response.states) {
        this.isRecording = response.states.isRecording || false;
        this.isAutoFilling = response.states.isAutoFilling || false;
        console.log('Popup状态同步完成:', {
          isRecording: this.isRecording,
          isAutoFilling: this.isAutoFilling,
          isLocalFile: isLocalFile
        });
        this.updateUIBasedOnState();
        this.updateStatus();
      }
    } catch (error) {
      console.error('Popup状态同步失败:', error);
      this.updateStatus();
    }
  }

  updateUIBasedOnState() {
    // 更新记录按钮
    if (this.isRecording) {
      this.recordBtn.classList.add('active');
      this.recordBtn.querySelector('.btn-text').textContent = '停止记录';
      this.recordBtn.querySelector('.btn-icon').textContent = '⏹️';
    } else {
      this.recordBtn.classList.remove('active');
      this.recordBtn.querySelector('.btn-text').textContent = '开始记录';
      this.recordBtn.querySelector('.btn-icon').textContent = '🔴';
    }

    // 更新自动填写按钮
    if (this.isAutoFilling) {
      this.autoFillBtn.classList.add('active');
      this.autoFillBtn.querySelector('.btn-text').textContent = '停止填写';
      this.autoFillBtn.querySelector('.btn-icon').textContent = '⏹️';
    } else {
      this.autoFillBtn.classList.remove('active');
      this.autoFillBtn.querySelector('.btn-text').textContent = '自动填写';
      this.autoFillBtn.querySelector('.btn-icon').textContent = '🤖';
    }
  }

  bindElements() {
    this.recordBtn = document.getElementById('recordBtn');
    this.autoFillBtn = document.getElementById('autoFillBtn');
    this.exportBtn = document.getElementById('exportBtn');
    this.importBtn = document.getElementById('importBtn');
    this.clearBtn = document.getElementById('clearBtn');
    this.saveConfigBtn = document.getElementById('saveConfigBtn');

    this.totalAnswers = document.getElementById('totalAnswers');
    this.lastUpdated = document.getElementById('lastUpdated');
    this.statusIndicator = document.getElementById('statusIndicator');
    this.statusText = document.getElementById('statusText');

    this.llmEnabled = document.getElementById('llmEnabled');
    this.llmConfig = document.getElementById('llmConfig');
    this.apiUrl = document.getElementById('apiUrl');
    this.apiKey = document.getElementById('apiKey');
    this.model = document.getElementById('model');

    this.fileInput = document.getElementById('fileInput');
    this.notification = document.getElementById('notification');
    this.notificationText = document.getElementById('notificationText');
  }

  bindEvents() {
    this.recordBtn.addEventListener('click', () => this.toggleRecording());
    this.autoFillBtn.addEventListener('click', () => this.toggleAutoFill());
    this.exportBtn.addEventListener('click', () => this.exportData());
    this.importBtn.addEventListener('click', () => this.importData());
    this.clearBtn.addEventListener('click', () => this.clearData());
    this.saveConfigBtn.addEventListener('click', () => this.saveLLMConfig());

    this.llmEnabled.addEventListener('change', (e) => {
      this.llmConfig.style.display = e.target.checked ? 'block' : 'none';
    });

    this.fileInput.addEventListener('change', (e) => this.handleFileImport(e));
  }

  async toggleRecording() {
    try {
      const action = this.isRecording ? 'stopRecording' : 'startRecording';

      // 通过background.js控制状态
      const response = await chrome.runtime.sendMessage({ action });

      if (response && response.success) {
        // 更新本地状态
        this.isRecording = !this.isRecording;

        // 更新UI
        if (this.isRecording) {
          this.showNotification('已开始记录答案', 'success');
        } else {
          this.showNotification('已停止记录答案', 'success');
        }

        this.updateUIBasedOnState();
        this.updateStatus();
      } else {
        this.showNotification('状态更新失败', 'error');
        console.error('Background response:', response);
      }
    } catch (error) {
      this.showNotification(`操作失败: ${error.message}`, 'error');
      console.error('Toggle recording error:', error);
    }
  }

  async toggleAutoFill() {
    try {
      const action = this.isAutoFilling ? 'stopAutoFill' : 'startAutoFill';

      // 通过background.js控制状态
      const response = await chrome.runtime.sendMessage({ action });

      if (response && response.success) {
        // 更新本地状态
        this.isAutoFilling = !this.isAutoFilling;

        // 更新UI
        if (this.isAutoFilling) {
          this.showNotification('已开始自动填写', 'success');
        } else {
          this.showNotification('已停止自动填写', 'success');
        }

        this.updateUIBasedOnState();
        this.updateStatus();
      } else {
        this.showNotification('状态更新失败', 'error');
        console.error('Background response:', response);
      }
    } catch (error) {
      this.showNotification(`操作失败: ${error.message}`, 'error');
      console.error('Toggle auto-fill error:', error);
    }
  }

  async loadStatistics() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getStatistics' });
      const stats = response.stats;

      this.totalAnswers.textContent = stats.totalAnswers;

      if (stats.lastUpdated) {
        const lastDate = new Date(stats.lastUpdated);
        this.lastUpdated.textContent = this.formatDate(lastDate);
      }
    } catch (error) {
      console.error('Load statistics error:', error);
    }
  }

  async loadLLMConfig() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getLLMConfig' });
      const config = response.config;

      if (config) {
        this.llmEnabled.checked = config.enabled || false;
        this.apiUrl.value = config.apiUrl || '';
        this.apiKey.value = config.apiKey || '';
        this.model.value = config.model || 'gpt-3.5-turbo';
        this.llmConfig.style.display = config.enabled ? 'block' : 'none';
      }
    } catch (error) {
      console.error('Load LLM config error:', error);
    }
  }

  async saveLLMConfig() {
    const config = {
      enabled: this.llmEnabled.checked,
      apiUrl: this.apiUrl.value.trim(),
      apiKey: this.apiKey.value.trim(),
      model: this.model.value
    };

    if (config.enabled && (!config.apiUrl || !config.apiKey)) {
      this.showNotification('请填写完整的API配置', 'warning');
      return;
    }

    try {
      await chrome.runtime.sendMessage({ action: 'saveLLMConfig', config });
      this.showNotification('LLM配置已保存', 'success');
    } catch (error) {
      this.showNotification('保存配置失败', 'error');
      console.error('Save LLM config error:', error);
    }
  }

  async exportData() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'exportDatabase' });
      const data = response.data;

      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json'
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `assessment-data-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      this.showNotification('数据导出成功', 'success');
    } catch (error) {
      this.showNotification('导出数据失败', 'error');
      console.error('Export data error:', error);
    }
  }

  importData() {
    this.fileInput.click();
  }

  async handleFileImport(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      if (!data.answers || !Array.isArray(data.answers)) {
        throw new Error('无效的数据格式');
      }

      await chrome.runtime.sendMessage({ action: 'importDatabase', data });
      this.loadStatistics();
      this.showNotification(`成功导入 ${data.answers.length} 条答案记录`, 'success');
    } catch (error) {
      this.showNotification('导入数据失败：' + error.message, 'error');
      console.error('Import data error:', error);
    }

    this.fileInput.value = '';
  }

  async clearData() {
    if (!confirm('确定要清空所有数据吗？此操作不可恢复。')) {
      return;
    }

    try {
      const emptyData = {
        answers: [],
        createdAt: new Date().toISOString()
      };

      await chrome.runtime.sendMessage({ action: 'importDatabase', data: emptyData });
      this.loadStatistics();
      this.showNotification('数据已清空', 'success');
    } catch (error) {
      this.showNotification('清空数据失败', 'error');
      console.error('Clear data error:', error);
    }
  }

  updateStatus() {
    this.statusIndicator.className = 'status-indicator';

    if (this.isRecording) {
      this.statusIndicator.classList.add('recording');
      this.statusText.textContent = '记录中';
    } else if (this.isAutoFilling) {
      this.statusIndicator.classList.add('autofilling');
      this.statusText.textContent = '自动填写中';
    } else {
      this.statusText.textContent = '就绪';
    }
  }

  showNotification(message, type = 'success') {
    this.notificationText.textContent = message;
    this.notification.className = `notification ${type}`;
    this.notification.classList.add('show');

    setTimeout(() => {
      this.notification.classList.remove('show');
    }, 3000);
  }

  formatDate(date) {
    const now = new Date();
    const diff = now - date;
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    if (days === 0) {
      const hours = Math.floor(diff / (1000 * 60 * 60));
      if (hours === 0) {
        const minutes = Math.floor(diff / (1000 * 60));
        return minutes <= 1 ? '刚刚' : `${minutes}分钟前`;
      }
      return `${hours}小时前`;
    } else if (days === 1) {
      return '昨天';
    } else if (days < 7) {
      return `${days}天前`;
    } else {
      return date.toLocaleDateString();
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new PopupController();
});