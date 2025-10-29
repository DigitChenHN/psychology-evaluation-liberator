class AnswerDatabase {
    constructor() {
        this.initializeDatabase();
    }

    async initializeDatabase() {
        const result = await chrome.storage.local.get(['answerDatabase']);
        if (!result.answerDatabase) {
            await chrome.storage.local.set({
                answerDatabase: {
                    answers: [],
                    createdAt: new Date().toISOString()
                }
            });
        }
    }

    async saveAnswer(answer) {
        console.log('[DATABASE] 开始保存答案:', answer);

        try {
            const result = await chrome.storage.local.get(['answerDatabase']);
            const database = result.answerDatabase;

            if (!database) {
                console.error('[DATABASE] 数据库未初始化');
                throw new Error('数据库未初始化');
            }

            // 检查是否存在相同questionId的记录
            const existingIndex = database.answers.findIndex(a =>
                a.questionId === answer.questionId
            );

            const answerWithId = {
                ...answer,
                id: Date.now().toString(),
                recordId: Date.now().toString()
            };

            if (existingIndex !== -1) {
                // 🔑 覆盖已存在的题目答案，而不是追加
                console.log('[DATABASE] 更新已存在的题目答案，questionId:', answer.questionId);
                database.answers[existingIndex] = {
                    ...answerWithId,
                    updatedAt: new Date().toISOString()
                };
                console.log('[DATABASE] 答案更新成功，旧答案已被覆盖');
            } else {
                // 新题目，追加记录
                console.log('[DATABASE] 添加新题目答案，questionId:', answer.questionId);
                database.answers.push(answerWithId);
                console.log('[DATABASE] 新答案添加成功');
            }

            await chrome.storage.local.set({ answerDatabase: database });
            console.log('[DATABASE] 数据库保存成功，当前答案总数:', database.answers.length);
            console.log('[DATABASE] 答案已保存:', answerWithId);
        } catch (error) {
            console.error('[DATABASE] 保存答案失败:', error);
            throw error;
        }
    }

    async findAnswer(questionId, options) {
        console.log('[DATABASE] 开始查找答案，questionId:', questionId);

        const result = await chrome.storage.local.get(['answerDatabase']);
        const database = result.answerDatabase;

        // 获取该题目的所有答案记录
        const questionAnswers = database.answers.filter(answer =>
            answer.questionId === questionId
        );

        console.log(`[DATABASE] 找到该题目的 ${questionAnswers.length} 个历史记录`);

        if (questionAnswers.length > 0) {
            // 按时间戳排序（优先使用updatedAt，其次使用timestamp）
            questionAnswers.sort((a, b) => {
                const timeA = new Date(a.updatedAt || a.timestamp);
                const timeB = new Date(b.updatedAt || b.timestamp);
                return timeB - timeA; // 降序排列，最新的在前
            });

            const latestAnswer = questionAnswers[0];
            console.log('[DATABASE] 使用最新答案:', {
                optionText: latestAnswer.optionText.substring(0, 20) + '...',
                updatedAt: latestAnswer.updatedAt || latestAnswer.timestamp
            });

            // 检查最新答案是否在当前选项中
            if (options.includes(latestAnswer.optionText)) {
                return latestAnswer.optionText;
            } else {
                console.log('[DATABASE] 最新答案不在当前选项中，尝试匹配');
                // 降级到原有的精确匹配逻辑
                const exactMatch = questionAnswers.find(answer =>
                    answer.question === latestAnswer.question && options.includes(answer.optionText)
                );
                return exactMatch ? exactMatch.optionText : null;
            }
        }

        console.log('[DATABASE] 该题目暂无历史记录');
        return null;
    }

    async findSimilarAnswer(question, options) {
        const result = await chrome.storage.local.get(['answerDatabase']);
        const database = result.answerDatabase;

        for (const answer of database.answers) {
            const similarity = this.calculateSimilarity(question, answer.question);
            if (similarity > 0.8) {
                const matchedOption = options.find(opt =>
                    this.calculateSimilarity(opt, answer.optionText) > 0.8
                );
                if (matchedOption) {
                    return {...answer, optionText: matchedOption };
                }
            }
        }
        return null;
    }

    calculateSimilarity(text1, text2) {
        const longer = text1.length > text2.length ? text1 : text2;
        const shorter = text1.length > text2.length ? text2 : text1;

        if (longer.length === 0) return 1.0;

        const editDistance = this.levenshteinDistance(longer, shorter);
        return (longer.length - editDistance) / longer.length;
    }

    levenshteinDistance(str1, str2) {
        const matrix = [];

        for (let i = 0; i <= str2.length; i++) {
            matrix[i] = [i];
        }

        for (let j = 0; j <= str1.length; j++) {
            matrix[0][j] = j;
        }

        for (let i = 1; i <= str2.length; i++) {
            for (let j = 1; j <= str1.length; j++) {
                if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
                    matrix[i][j] = matrix[i - 1][j - 1];
                } else {
                    matrix[i][j] = Math.min(
                        matrix[i - 1][j - 1] + 1,
                        matrix[i][j - 1] + 1,
                        matrix[i - 1][j] + 1
                    );
                }
            }
        }

        return matrix[str2.length][str1.length];
    }

    async getLLMAnswer(question, options) {
            try {
                const result = await chrome.storage.local.get(['answerDatabase', 'llmConfig']);
                const database = result.answerDatabase;
                const llmConfig = result.llmConfig;

                if (!llmConfig || !llmConfig.enabled) {
                    return null;
                }

                const similarAnswers = database.answers.filter(answer =>
                    this.calculateSimilarity(question, answer.question) > 0.5
                ).slice(0, 5);

                const prompt = `根据用户历史答题记录，为以下问题推荐最合适的答案：

问题：${question}

选项：
${options.map((opt, index) => `${index + 1}. ${opt}`).join('\n')}

用户相似题目的历史答案：
${similarAnswers.map(answer => `问题：${answer.question}\n答案：${answer.optionText}`).join('\n\n')}

请根据用户的答题模式，推荐最合适的答案选项（只回答选项内容，不要序号）：`;

      const response = await fetch(llmConfig.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${llmConfig.apiKey}`
        },
        body: JSON.stringify({
          model: llmConfig.model || 'gpt-3.5-turbo',
          messages: [
            {
              role: 'user',
              content: prompt
            }
          ],
          max_tokens: 100,
          temperature: 0.3
        })
      });

      if (!response.ok) {
        throw new Error('LLM API调用失败');
      }

      const data = await response.json();
      const llmAnswer = data.choices[0].message.content.trim();

      const matchedOption = options.find(opt =>
        llmAnswer.includes(opt) || opt.includes(llmAnswer)
      );

      return matchedOption || llmAnswer;
    } catch (error) {
      console.error('LLM推理失败:', error);
      return null;
    }
  }

  async getStatistics() {
    const result = await chrome.storage.local.get(['answerDatabase']);
    const database = result.answerDatabase;

    return {
      totalAnswers: database.answers.length,
      createdAt: database.createdAt,
      lastUpdated: database.answers.length > 0
        ? Math.max(...database.answers.map(a => new Date(a.timestamp).getTime()))
        : database.createdAt
    };
  }
}

// 全局状态管理
class StateManager {
  constructor() {
    this.states = {
      isRecording: false,
      isAutoFilling: false
    };
    this.initializeStates();
  }

  async initializeStates() {
    const result = await chrome.storage.local.get(['extensionStates']);
    if (result.extensionStates) {
      this.states = result.extensionStates;
    }
  }

  async updateState(key, value) {
    this.states[key] = value;
    await chrome.storage.local.set({ extensionStates: this.states });
    console.log(`状态更新: ${key} = ${value}`);
  }

  async getState(key) {
    return this.states[key];
  }

  async getAllStates() {
    return { ...this.states };
  }
}

const answerDatabase = new AnswerDatabase();
const stateManager = new StateManager();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('收到消息:', request.action, request);
  
  switch (request.action) {
    case 'saveAnswer':
      console.log('[BACKGROUND] 收到saveAnswer请求:', request);
      console.log('[BACKGROUND] 答案数据:', request.answer);
      
      if (request.answer) {
        console.log('[BACKGROUND] 开始保存答案...');
        try {
          answerDatabase.saveAnswer(request.answer);
          console.log('[BACKGROUND] 答案保存成功:', request.answer);
          sendResponse({ success: true, message: '答案已保存' });
        } catch (error) {
          console.error('[BACKGROUND] 保存答案时发生错误:', error);
          sendResponse({ success: false, error: error.message });
        }
      } else {
        console.error('[BACKGROUND] 保存答案失败：数据为空');
        sendResponse({ success: false, error: '数据为空' });
      }
      break;

    case 'getAnswer':
      answerDatabase.findAnswer(request.question, request.options)
        .then(answer => sendResponse({ answer }))
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'getStatistics':
      answerDatabase.getStatistics()
        .then(stats => sendResponse({ stats }))
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'exportDatabase':
      chrome.storage.local.get(['answerDatabase'])
        .then(result => sendResponse({ data: result.answerDatabase }))
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'importDatabase':
      chrome.storage.local.set({ answerDatabase: request.data })
        .then(() => sendResponse({ success: true }))
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'saveLLMConfig':
      chrome.storage.local.set({ llmConfig: request.config })
        .then(() => sendResponse({ success: true }))
        .catch(error => sendResponse({ error: error.message }));
      break;

    case 'getLLMConfig':
      chrome.storage.local.get(['llmConfig'])
        .then(result => sendResponse({ config: result.llmConfig }))
        .catch(error => sendResponse({ error: error.message }));
      break;

    case 'updateState':
      stateManager.updateState(request.key, request.value)
        .then(() => sendResponse({ success: true }))
        .catch(error => sendResponse({ error: error.message }));
      break;

    case 'getState':
      stateManager.getState(request.key)
        .then(value => sendResponse({ value }))
        .catch(error => sendResponse({ error: error.message }));
      break;

    case 'getAllStates':
      stateManager.getAllStates()
        .then(states => sendResponse({ states }))
        .catch(error => sendResponse({ error: error.message }));
      break;

    case 'startRecording':
      stateManager.updateState('isRecording', true)
        .then(() => {
          // 通知所有标签页开始记录
          chrome.tabs.query({}, tabs => {
            tabs.forEach(tab => {
              chrome.tabs.sendMessage(tab.id, { action: 'startRecording' }).catch(() => {});
            });
          });
          sendResponse({ success: true });
        })
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'stopRecording':
      stateManager.updateState('isRecording', false)
        .then(() => {
          // 通知所有标签页停止记录
          chrome.tabs.query({}, tabs => {
            tabs.forEach(tab => {
              chrome.tabs.sendMessage(tab.id, { action: 'stopRecording' }).catch(() => {});
            });
          });
          sendResponse({ success: true });
        })
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'startAutoFill':
      stateManager.updateState('isAutoFilling', true)
        .then(() => {
          // 通知所有标签页开始自动填写
          chrome.tabs.query({}, tabs => {
            tabs.forEach(tab => {
              chrome.tabs.sendMessage(tab.id, { action: 'startAutoFill' }).catch(() => {});
            });
          });
          sendResponse({ success: true });
        })
        .catch(error => sendResponse({ error: error.message }));
      return true;

    case 'stopAutoFill':
      stateManager.updateState('isAutoFilling', false)
        .then(() => {
          // 通知所有标签页停止自动填写
          chrome.tabs.query({}, tabs => {
            tabs.forEach(tab => {
              chrome.tabs.sendMessage(tab.id, { action: 'stopAutoFill' }).catch(() => {});
            });
          });
          sendResponse({ success: true });
        })
        .catch(error => sendResponse({ error: error.message }));
      return true;

    default:
      console.warn('未知的消息类型:', request.action);
      sendResponse({ error: '未知的消息类型' });
      break;
  }
  
  // 返回 true 表示我们将异步发送响应
  return true;
});