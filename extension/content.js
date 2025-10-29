class QuestionDetector {
    constructor() {
        this.isRecording = false;
        this.isAutoFilling = false;
        this.currentQuestion = null;
        this.allQuestions = [];
        this.trackedQuestions = new Set(); // 防止重复记录
        this.answeredQuestions = new Set(); // 已自动填写的题目

        // 多选择器策略配置
        this.selectorStrategies = {
            optionText: [
                '[data-cls="content__desc"]', // 真实平台主要选择器
                '.xXxTj',                     // 通用选择器
                '.content__desc',               // 备用选择器
                'span[data-cls="content__desc"]' // 标签变体
            ],
            questionText: [
                'pre.twGH7',
                '[data-cls="customrichtext"]',
                '.twGH7',
                '.question-text'
            ],
            questionContainer: [
                '.answerquestion',
                '[data-semila="QuestionSmallStem"]',
                '.question-container'
            ],
            optionContainer: [
                '.single-choice__item',
                '[data-semila="QuestionOptions"]',
                '.option-item'
            ]
        };

        this.init();
    }

    init() {
        console.log('[INIT] 开始初始化插件...');
        console.log('[INIT] 当前页面URL:', window.location.href);
        console.log('[INIT] 用户代理:', navigator.userAgent);

        this.setupMessageListener();
        this.detectQuestions();
        this.observeChanges();
        this.syncStateFromBackground();

        console.log('[INIT] 插件初始化完成');
    }

    async syncStateFromBackground() {
        console.log('[SYNC] 开始同步状态...');
        try {
            const response = await chrome.runtime.sendMessage({ action: 'getAllStates' });

            if (chrome.runtime.lastError) {
                console.error('[ERROR] Chrome运行时错误:', chrome.runtime.lastError);
                return;
            }

            if (response && response.states) {
                this.isRecording = response.states.isRecording || false;
                this.isAutoFilling = response.states.isAutoFilling || false;

                console.log('[SYNC] 状态同步完成:', {
                    isRecording: this.isRecording,
                    isAutoFilling: this.isAutoFilling,
                    hasCurrentQuestion: !!this.currentQuestion
                });

                // 如果状态为激活状态，启动相应功能
                if (this.isRecording) {
                    console.log('[SYNC] 激活记录模式，设置答案跟踪');
                    this.setupAnswerTracking();
                }
                if (this.isAutoFilling) {
                    console.log('[SYNC] 激活自动填写模式');
                    this.autoFillCurrentQuestion();
                }
            } else {
                console.log('[WARN] 未收到有效的状态响应');
            }
        } catch (error) {
            console.error('[ERROR] 状态同步失败:', error);
        }
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            switch (request.action) {
                case 'startRecording':
                    this.startRecording();
                    sendResponse({ success: true });
                    break;
                case 'stopRecording':
                    this.stopRecording();
                    sendResponse({ success: true });
                    break;
                case 'startAutoFill':
                    this.startAutoFill();
                    sendResponse({ success: true });
                    break;
                case 'stopAutoFill':
                    this.stopAutoFill();
                    sendResponse({ success: true });
                    break;
            }
        });
    }

    // 检测题目
    detectQuestions() {
        console.log('[DETECT] 开始检测题目...');

        // 使用多选择器策略查找题目容器
        const allQuestionElements = [];
        for (const selector of this.selectorStrategies.questionContainer) {
            const elements = Array.from(document.querySelectorAll(selector));
            if (elements.length > 0) {
                allQuestionElements.push(...elements);
                console.log(`[DETECT] 使用选择器 ${selector} 找到 ${elements.length} 个题目元素`);
                break; // 找到第一个成功的选择器就停止
            }
        }

        if (allQuestionElements.length === 0) {
            console.log('[ERROR] 未检测到题目，当前页面可能不是测评页面');
            this.currentQuestion = null;
            return;
        }

        console.log(`[DETECT] 总共找到 ${allQuestionElements.length} 个题目元素`);

        // 优先适配真实平台的单题目显示模式
        let visibleQuestions = [];

        // 检查是否是真实平台的单题目模式
        const isSingleQuestionMode = allQuestionElements.length === 1 ||
            (allQuestionElements.length > 1 && this.isSingleQuestionPlatform(allQuestionElements));

        if (isSingleQuestionMode) {
            // 单题目模式：找到当前显示的题目
            visibleQuestions = allQuestionElements.filter(q => {
                const rect = q.getBoundingClientRect();
                const isVisible = rect.height > 0 &&
                    getComputedStyle(q).display !== 'none' &&
                    getComputedStyle(q).visibility !== 'hidden';
                console.log(`[DETECT] 题目可见性检查: height=${rect.height}, display=${getComputedStyle(q).display}, visible=${isVisible}`);
                return isVisible;
            });
        } else {
            // 多题目模式：类似test-page.html
            visibleQuestions = allQuestionElements.filter(q => {
                const rect = q.getBoundingClientRect();
                const isInViewport = rect.top >= 0 && rect.bottom <= window.innerHeight && rect.height > 0;
                return isInViewport;
            });
        }

        console.log(`[DETECT] 检测模式: ${isSingleQuestionMode ? '单题目模式' : '多题目模式'}, 可见题目数: ${visibleQuestions.length}`);

        // 智能选择题目
        if (visibleQuestions.length > 0) {
            // 优先选择第一个可见的题目
            const targetQuestion = visibleQuestions[0];
            this.currentQuestion = this.parseQuestion(targetQuestion);

            if (this.currentQuestion) {
                console.log('[SUCCESS] 检测到题目:', this.currentQuestion.text.substring(0, 50) + '...');
                console.log('[SUCCESS] 题目ID:', this.currentQuestion.id);
                console.log('[SUCCESS] 选项数量:', this.currentQuestion.options.length);
            } else {
                console.log('[ERROR] 题目解析失败');
                this.currentQuestion = null;
            }
        } else {
            this.currentQuestion = null;
            console.log('[INFO] 未找到可见的题目');
        }
    }

    // 检查是否为单题目平台
    isSingleQuestionPlatform(questionElements) {
        // 检查题目元素的特征，判断是否为真实测评平台
        const firstQuestion = questionElements[0];

        // 真实平台特征：复杂的嵌套结构，包含data-cls属性
        const hasComplexStructure = firstQuestion.querySelector('[data-cls]') !== null;
        const hasNestedStructure = firstQuestion.querySelector('.aY-LL, .IRq39, .hVZfy') !== null;

        console.log(`[DETECT] 平台特征检查: 复杂结构=${hasComplexStructure}, 嵌套结构=${hasNestedStructure}`);

        return hasComplexStructure || hasNestedStructure;
    }

    parseQuestion(questionElement) {
        console.log('[DETECT] 开始解析题目元素:', questionElement);

        // 使用多选择器策略查找问题文本
        const questionTextElement = this.trySelectors(questionElement, this.selectorStrategies.questionText);
        let questionText = '';

        if (questionTextElement) {
            questionText = questionTextElement.textContent.trim();
            console.log('[DETECT] 找到问题文本:', questionText.substring(0, 50) + '...');
        } else {
            console.log('[ERROR] 未找到问题文本元素');
            return null;
        }

        // 使用多选择器策略查找选项
        const optionElements = this.trySelectorsAll(questionElement, this.selectorStrategies.optionContainer);
        const options = [];

        if (optionElements.length === 0) {
            console.log('[ERROR] 未找到选项元素');
            return null;
        }

        optionElements.forEach((item, index) => {
            const optionTextElement = this.trySelectors(item, this.selectorStrategies.optionText);
            if (optionTextElement) {
                const optionText = optionTextElement.textContent.trim();
                console.log(`[DETECT] 选项 ${index}:`, optionText.substring(0, 30) + '...');
                options.push({
                    text: optionText,
                    element: item,
                    index: index
                });
            } else {
                console.log(`[ERROR] 选项 ${index}: 未找到文本元素`);
            }
        });

        console.log(`[DETECT] 共找到 ${options.length} 个选项`);

        if (options.length === 0) {
            return null;
        }

        return {
            id: this.generateQuestionId(questionText, questionElement),
            text: questionText,
            element: questionElement,
            options: options
        };
    }

    // 智能题目ID生成（基于题目文本哈希，用于关联同一题目的多次记录）
    generateQuestionId(questionText, questionElement = null) {
        // 优先使用题目内容生成哈希ID，确保同一题目始终有相同的ID
        if (questionText) {
            // 简单哈希函数
            const hash = this.simpleHash(questionText);
            return `question_${hash}`;
        }

        // 备用方案：使用DOM结构特征
        if (questionElement) {
            const classList = Array.from(questionElement.classList).join('.');
            const tag = questionElement.tagName.toLowerCase();
            return `element_${tag}_${this.simpleHash(classList)}`;
        }

        // 最后备用：时间戳
        return `question_${Date.now()}`;
    }

    // 简单哈希函数
    simpleHash(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // 转换为32位整数
        }
        return Math.abs(hash).toString(36);
    }

    // 选择器工具方法
    trySelectors(element, selectors) {
        for (const selector of selectors) {
            const found = element.querySelector(selector);
            if (found) {
                console.log(`[SELECTOR] 成功使用选择器: ${selector}`);
                return found;
            }
        }
        console.log(`[SELECTOR] 所有选择器都失败: ${selectors.join(', ')}`);
        return null;
    }

    trySelectorsAll(element, selectors) {
        for (const selector of selectors) {
            const found = element.querySelectorAll(selector);
            if (found.length > 0) {
                console.log(`[SELECTOR] 成功使用选择器: ${selector}, 找到 ${found.length} 个元素`);
                return Array.from(found);
            }
        }
        console.log(`[SELECTOR] 所有选择器都失败: ${selectors.join(', ')}`);
        return [];
    }

    // 监听页面变化（适配真实测评页面的跳转机制）
    observeChanges() {
        const observer = new MutationObserver((mutations) => {
            let shouldUpdate = false;

            mutations.forEach((mutation) => {
                if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                    // 使用多选择器策略检查是否添加了题目相关的元素
                    const addedElements = Array.from(mutation.addedNodes).filter(node => {
                        if (node.nodeType !== 1) return false;

                        // 检查节点本身
                        const hasQuestionClass = this.selectorStrategies.questionContainer.some(selector =>
                            node.classList && node.classList.contains(selector.replace('.', ''))
                        );

                        // 检查子元素
                        const hasQuestionElement = this.selectorStrategies.questionContainer.some(selector =>
                            node.querySelector && node.querySelector(selector)
                        );

                        const hasOptionElement = this.selectorStrategies.optionContainer.some(selector =>
                            node.querySelector && node.querySelector(selector)
                        );

                        const hasTextElement = this.selectorStrategies.questionText.some(selector =>
                            node.querySelector && node.querySelector(selector)
                        );

                        return hasQuestionClass || hasQuestionElement || hasOptionElement || hasTextElement;
                    });

                    if (addedElements.length > 0) {
                        console.log('[DETECT] 检测到新增题目相关元素');
                        shouldUpdate = true;
                    }
                }

                if (mutation.type === 'attributes') {
                    // 检查属性变化是否影响题目元素
                    const targetElement = mutation.target;

                    const affectsQuestion = this.selectorStrategies.questionContainer.some(selector =>
                        targetElement.classList && targetElement.classList.contains(selector.replace('.', ''))
                    );

                    const affectsOption = this.selectorStrategies.optionContainer.some(selector =>
                        targetElement.classList && targetElement.classList.contains(selector.replace('.', ''))
                    );

                    const affectsText = this.selectorStrategies.questionText.some(selector =>
                        targetElement.classList && targetElement.classList.contains(selector.replace('.', ''))
                    );

                    if (affectsQuestion || affectsOption || affectsText) {
                        console.log('[DETECT] 检测到题目相关属性变化:', mutation.attributeName);
                        shouldUpdate = true;
                    }
                }
            });

            if (shouldUpdate) {
                console.log('检测到页面变化，重新检测题目');
                setTimeout(() => {
                    this.detectQuestions();
                    if (this.isRecording) {
                        console.log('记录模式：为新题目设置跟踪');
                        this.setupAnswerTracking();
                    }
                    if (this.isAutoFilling && this.currentQuestion) {
                        console.log('自动填写模式：尝试填写新题目');
                        this.autoFillCurrentQuestion();
                    }
                }, 800); // 增加延迟，确保页面完全加载
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['style', 'class', 'data-cls', 'data-semila']
        });

        console.log('[SUCCESS] 已启动页面变化监听（适配真实测评平台和测试页面）');
    }

    async startRecording() {
        this.isRecording = true;
        this.trackedQuestions.clear(); // 清空之前记录的题目
        console.log('开始记录答案，清空历史记录');

        // 同步到background
        try {
            await chrome.runtime.sendMessage({ action: 'updateState', key: 'isRecording', value: true });
        } catch (error) {
            console.error('同步记录状态失败:', error);
        }

        // 立即检测当前题目
        this.detectQuestions();

        // 设置答案跟踪
        this.setupAnswerTracking();

        console.log('记录状态已启动，当前题目:', this.currentQuestion ? this.currentQuestion.text.substring(0, 50) : '无');
    }

    async stopRecording() {
        this.isRecording = false;
        console.log('停止记录答案');
        this.removeAnswerTracking();

        // 同步到background
        try {
            await chrome.runtime.sendMessage({ action: 'updateState', key: 'isRecording', value: false });
        } catch (error) {
            console.error('同步记录状态失败:', error);
        }
    }

    setupAnswerTracking() {
        console.log('[TRACK] 开始设置答案记录跟踪');

        if (!this.currentQuestion) {
            console.log('[ERROR] 当前没有可见题目，无法设置记录');
            return;
        }

        console.log('[TRACK] 正在为题目设置记录功能:', this.currentQuestion.text.substring(0, 50) + '...');
        console.log('[TRACK] 题目ID:', this.currentQuestion.id);
        console.log('[TRACK] 记录模式状态:', this.isRecording);

        // 🔑 移除重复记录阻止逻辑，允许同一题目被多次记录
        // const questionId = this.currentQuestion.id;
        // trackedQuestions现在仅用于跟踪状态，不阻止答案保存

        // 使用多选择器策略查找选项元素
        const optionElements = this.trySelectorsAll(
            this.currentQuestion.element,
            this.selectorStrategies.optionContainer
        );

        console.log(`[TRACK] 找到 ${optionElements.length} 个选项`);

        if (optionElements.length === 0) {
            console.log('[ERROR] 未找到选项元素，所有选择器都失败');
            return;
        }

        // 为每个选项设置事件监听器
        optionElements.forEach((option, index) => {
            console.log(`[TRACK] 处理选项 ${index}`);

            // 改进的监听器管理：使用WeakSet跟踪监听器
            if (!option._answerClickHandler) {
                // 创建新的事件监听器
                const clickHandler = async (e) => {
                    console.log(`[TRACK] 选项 ${index} 被点击`);

                    // 实时获取当前题目和选项信息，避免缓存问题
                    const currentOptions = this.currentQuestion?.options || [];
                    const optionText = currentOptions[index]?.text;

                    if (!optionText) {
                        console.log('[ERROR] 无法获取选项文本，可能页面结构已变化');
                        return;
                    }

                    if (this.isRecording) {
                        console.log('[TRACK] 记录模式中，准备保存答案...');
                        console.log('[TRACK] 选项文本:', optionText.substring(0, 30) + '...');

                        const answer = {
                            question: this.currentQuestion.text,
                            selectedOption: index,
                            optionText: optionText,
                            timestamp: new Date().toISOString()
                        };

                        console.log('[TRACK] 构建的答案对象:', answer);

                        // 调用saveAnswer方法
                        try {
                            await this.saveAnswer(this.currentQuestion.text, optionText, index);
                            this.trackedQuestions.add(questionId); // 标记为已记录
                            console.log(`[SUCCESS] 已记录答案: ${optionText.substring(0, 20)}...`);
                        } catch (error) {
                            console.error('[ERROR] 保存答案时发生错误:', error);
                        }
                    } else {
                        console.log('[INFO] 非记录模式，不保存答案');
                    }
                };

                // 保存处理器引用并添加监听器
                option._answerClickHandler = clickHandler;
                option.addEventListener('click', clickHandler, false); // 使用冒泡阶段
                console.log(`[TRACK] 已为选项 ${index} 添加点击监听器`);
            } else {
                console.log(`[INFO] 选项 ${index} 已有监听器，跳过重复添加`);
            }
        });

        console.log('[SUCCESS] 答案跟踪设置完成');
    }

    removeAnswerTracking() {
        console.log('[TRACK] 开始移除答案记录跟踪');

        if (!this.currentQuestion) {
            console.log('[INFO] 没有当前题目，无需移除跟踪');
            return;
        }

        // 使用多选择器策略查找选项元素
        const optionElements = this.trySelectorsAll(
            this.currentQuestion.element,
            this.selectorStrategies.optionContainer
        );

        let removedCount = 0;
        optionElements.forEach((option, index) => {
            if (option._answerClickHandler) {
                // 修复：使用与绑定时相同的参数
                option.removeEventListener('click', option._answerClickHandler, false);
                option._answerClickHandler = null;
                removedCount++;
                console.log(`[TRACK] 已移除选项 ${index} 的点击监听器`);
            }
        });

        console.log(`[TRACK] 共移除 ${removedCount} 个事件监听器`);
    }

    saveAnswer(question, optionText, optionIndex) {
        console.log('[SAVE] 开始保存答案...');

        // 验证输入参数
        if (!question || !optionText || optionIndex === undefined || optionIndex < 0) {
            console.error('[ERROR] 答案数据不完整或无效:', {
                question: question ? '已提供' : '缺失',
                optionText: optionText ? '已提供' : '缺失',
                optionIndex: optionIndex
            });
            return false;
        }

        const answer = {
            questionId: this.currentQuestion.id, // 🔑 添加questionId用于关联
            question: question.trim(),
            optionText: optionText.trim(),
            optionIndex: optionIndex,
            timestamp: new Date().toISOString(),
            userAgent: navigator.userAgent,
            url: window.location.href
        };

        console.log('[SAVE] 构建的答案对象:', {
            question: answer.question.substring(0, 30) + '...',
            optionText: answer.optionText.substring(0, 20) + '...',
            optionIndex: answer.optionIndex,
            timestamp: answer.timestamp
        });

        try {
            // 使用Promise包装以确保异步处理
            return new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                    action: 'saveAnswer',
                    answer: answer
                }, (response) => {
                    if (chrome.runtime.lastError) {
                        console.error('[ERROR] Chrome运行时错误:', chrome.runtime.lastError);
                        reject(chrome.runtime.lastError);
                        return;
                    }

                    console.log('[SAVE] 收到后台响应:', response);

                    if (response && response.success) {
                        console.log('[SUCCESS] 答案保存成功');
                        resolve(response);
                    } else {
                        const errorMsg = response?.error || '未知错误';
                        console.error('[ERROR] 答案保存失败:', errorMsg);
                        reject(new Error(errorMsg));
                    }
                });
            });
        } catch (error) {
            console.error('[ERROR] 发送消息时发生异常:', error);
            return Promise.reject(error);
        }
    }

    async startAutoFill() {
        this.isAutoFilling = true;
        this.answeredQuestions.clear(); // 清空之前自动填写的记录
        console.log('开始自动填写');

        // 同步到background
        try {
            await chrome.runtime.sendMessage({ action: 'updateState', key: 'isAutoFilling', value: true });
        } catch (error) {
            console.error('同步自动填写状态失败:', error);
        }

        this.autoFillCurrentQuestion();
    }

    async stopAutoFill() {
        this.isAutoFilling = false;
        console.log('停止自动填写');

        // 同步到background
        try {
            await chrome.runtime.sendMessage({ action: 'updateState', key: 'isAutoFilling', value: false });
        } catch (error) {
            console.error('同步自动填写状态失败:', error);
        }
    }

    async autoFillCurrentQuestion() {
        if (!this.currentQuestion || !this.isAutoFilling) return;

        // 检查是否已经自动填写过这个题目
        const questionId = this.currentQuestion.id;
        if (this.answeredQuestions.has(questionId)) {
            return;
        }

        try {
            console.log('正在获取答案，题目:', this.currentQuestion.text.substring(0, 50) + '...');

            const answer = await this.getAnswer(this.currentQuestion.id, this.currentQuestion.options.map(opt => opt.text));

            if (answer) {
                const optionIndex = this.currentQuestion.options.findIndex(
                    opt => opt.text === answer
                );

                if (optionIndex !== -1) {
                    // 检查是否已经选择了这个选项
                    const selectedElement = this.currentQuestion.element.querySelector('.single-choice__item.selected');
                    const targetElement = this.currentQuestion.options[optionIndex].element;

                    if (selectedElement !== targetElement) {
                        this.selectOption(optionIndex);
                        this.answeredQuestions.add(questionId);
                        console.log(`自动填写答案: ${answer}`);
                    } else {
                        console.log('该选项已被选择，跳过');
                    }
                } else {
                    console.log('未找到匹配的选项索引，跳过');
                }
            } else {
                console.log('未找到匹配的答案，跳过');
            }
        } catch (error) {
            console.error('获取答案失败:', error);
        }
    }

    // 获取答案
    async getAnswer(question, options) {
        console.log('获取答案:', question, '选项:', options);

        return new Promise((resolve) => {
            chrome.runtime.sendMessage({
                action: 'getAnswer',
                question: question,
                options: options
            }, (response) => {
                if (response && response.answer) {
                    console.log('获取答案成功:', response.answer);
                    resolve(response.answer);
                } else {
                    console.log('未找到答案');
                    resolve(null);
                }
            });
        });
    }

    selectOption(index) {
        if (this.currentQuestion && this.currentQuestion.options[index]) {
            try {
                const option = this.currentQuestion.options[index].element;

                // 创建更真实的点击事件序列
                const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window });
                const mouseup = new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window });
                const click = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });

                // 依次触发事件
                option.dispatchEvent(mousedown);
                option.dispatchEvent(mouseup);
                option.dispatchEvent(click);

                // 如果点击不生效，直接添加选中样式
                setTimeout(() => {
                    if (!option.classList.contains('selected')) {
                        // 移除其他选项的选中状态
                        this.currentQuestion.element.querySelectorAll('.single-choice__item').forEach(item => {
                            item.classList.remove('selected');
                        });

                        // 添加选中状态
                        option.classList.add('selected');
                        console.log('手动添加选中状态');
                    }
                }, 50);

            } catch (error) {
                console.error('选择选项失败:', error);

                // 直接设置选中状态
                const option = this.currentQuestion.options[index].element;
                this.currentQuestion.element.querySelectorAll('.single-choice__item').forEach(item => {
                    item.classList.remove('selected');
                });
                option.classList.add('selected');
            }
        }
    }
}

const questionDetector = new QuestionDetector();