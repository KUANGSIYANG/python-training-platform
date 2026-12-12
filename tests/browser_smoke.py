"""Optional real-browser integration checks: python -X utf8 tests/browser_smoke.py.

Requires Playwright and its Chromium browser. Uses a temporary browser profile
and ephemeral localhost port, without touching the learner's saved progress.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import LearningServer
from playwright.sync_api import sync_playwright, expect

KEY = 'pystep.progress.v1'
ARTIFACTS = Path(__file__).resolve().parents[1] / 'test-results'


def main():
    ARTIFACTS.mkdir(exist_ok=True)
    ai_data = tempfile.TemporaryDirectory()
    previous_ai_data = os.environ.get('PYSTEP_AI_DATA_DIR')
    os.environ['PYSTEP_AI_DATA_DIR'] = ai_data.name
    server = LearningServer(('127.0.0.1', 0))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f'http://127.0.0.1:{server.server_port}'
    old_progress = {'version': 1, 'drafts': {'1': server.problem_map[1]['solution']},
                    'accepted': [1, 303], 'attempts': {'1': {'count': 2, 'lastStatus': 'accepted', 'lastAt': int(time.time()*1000)}},
                    'notes': {'1': '旧版笔记'}, 'starred': [1], 'theme': 'light',
                    'lastProblem': 1, 'guideSeen': True}
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            context = browser.new_context(viewport={'width': 1440, 'height': 1000})
            context.add_init_script('if (!localStorage.getItem(' + json.dumps(KEY) + ')) localStorage.setItem(' + json.dumps(KEY) + ', ' + json.dumps(json.dumps(old_progress)) + ');')
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('dialog', lambda dialog: dialog.accept())

            def state():
                return page.evaluate('(key) => JSON.parse(localStorage.getItem(key))', KEY)

            def navigate(route, selector):
                page.goto(base + '/#' + route)
                expect(page.locator(selector).first).to_be_visible(timeout=20000)

            def submit(code):
                page.locator('#code-editor').fill(code)
                page.locator('#toolbar-submit').click()
                expect(page.locator('.result-summary')).to_be_visible(timeout=25000)
                expect(page.locator('#toolbar-submit')).to_be_enabled(timeout=25000)

            # Exercise the AI workbench without spending tokens or depending on
            # an external account. The local scratchpad request below is real.
            mock_record_id = 'a' * 64
            mock_record = {
                'id': mock_record_id,
                'title': 'Double a number',
                'english_prompt': 'Double a number with solve(x).\n\n## Requirements\n- Return x * 2.\n- Handle negative numbers.\n\nExample:\n```python\nsolve(3)  # 6\n```',
                'chinese_translation': '用 solve(x) 将数字加倍。',
                'initial_code': 'def solve(x):\n    pass',
                'answer_code': 'def solve(x):\n    return x * 2',
                'language': 'python',
            }
            ai_requests = []
            saved = {'value': False}

            def ai_response(route, payload):
                route.fulfill(status=200, content_type='application/json', body=json.dumps(payload, ensure_ascii=False))

            def ai_translate(route):
                ai_requests.append(('translate', route.request.post_data_json))
                ai_response(route, {'translation': mock_record['chinese_translation']})

            def ai_hint(route):
                ai_requests.append(('hint', route.request.post_data_json))
                ai_response(route, {'hint': '先考虑 x 与 2 的关系。'})

            def ai_evaluate(route):
                ai_requests.append(('evaluate', route.request.post_data_json))
                saved['value'] = True
                ai_response(route, {'verdict': 'correct', 'explanation': '示例和边界条件符合题意。',
                                    'issues': [], 'suggestions': [], 'translation': mock_record['chinese_translation'],
                                    'saved_id': mock_record_id})

            def ai_solved(route):
                if route.request.url.endswith('/api/ai/solved'):
                    items = [{'id': mock_record_id, 'title': mock_record['title']}] if saved['value'] else []
                    ai_response(route, {'items': items})
                else:
                    ai_response(route, mock_record)

            ask_requests = []

            def ai_ask(route):
                ask_requests.append(route.request.post_data_json)
                ai_response(route, {'answer': '用 **f-string** 更直观：`f"{x}"`。\n\n- 可读性更好\n- 少写拼接'})

            solve_requests = []

            def ai_solve(route):
                solve_requests.append(route.request.post_data_json)
                ai_response(route, {'code': 'def solve(x):\n    return x + x\n',
                                    'explanation': '用加法实现两倍。', 'file': 'main.py',
                                    'language': 'python', 'execution_mode': 'function'})

            page.route('**/api/ai/status', lambda route: ai_response(route, {'configured': True}))
            page.route('**/api/ai/translate', ai_translate)
            page.route('**/api/ai/hint', ai_hint)
            page.route('**/api/ai/evaluate', ai_evaluate)
            page.route('**/api/ai/ask', ai_ask)
            page.route('**/api/ai/solve', ai_solve)
            page.route('**/api/ai/solved*', ai_solved)
            page.route('**/api/ai/solved/**', ai_solved)

            page.goto(base + '/')
            expect(page.locator('#ai-english-input')).to_be_visible(timeout=20000)
            assert page.locator('iframe').count() == 0
            assert page.locator('#ai-language option').count() == 6
            assert page.locator('#legacy-nav').evaluate('(element) => !element.open')
            page.locator('#ai-english-input').fill(mock_record['english_prompt'])
            page.locator('#ai-original-input').fill(mock_record['initial_code'])
            page.locator('#ai-language').select_option('python')
            page.locator('#ai-mode').select_option('function')
            page.locator('#ai-start').click()
            expect(page.locator('#ai-code-editor')).to_have_value(mock_record['initial_code'])
            expect(page.locator('.ai-file-tab .ai-file-name')).to_have_text(['main.py', 'main_test.py'])
            expect(page.locator('#ai-highlight .syntax-keyword').first).to_have_text('def')
            keyword_color = page.locator('#ai-highlight .syntax-keyword').first.evaluate('(element) => getComputedStyle(element).color')
            base_color = page.locator('#ai-highlight').evaluate('(element) => getComputedStyle(element).color')
            assert keyword_color != base_color
            expect(page.locator('#ai-highlight .syntax-variable').first).to_have_text('x')
            variable_color = page.locator('#ai-highlight .syntax-variable').first.evaluate('(element) => getComputedStyle(element).color')
            assert variable_color != base_color
            expect(page.locator('#ai-highlight .syntax-function').first).to_have_text('solve')
            expect(page.locator('#ai-prompt-formatted h3').first).to_contain_text('Requirements')
            expect(page.locator('#ai-prompt-formatted li')).to_have_count(2)
            expect(page.locator('#ai-prompt-formatted pre code')).to_contain_text('solve(3)  # 6')
            page.locator('#ai-code-editor').fill(mock_record['answer_code'])
            expect(page.locator('#ai-highlight .syntax-operator').first).to_have_text('*')
            operator_color = page.locator('#ai-highlight .syntax-operator').first.evaluate('(element) => getComputedStyle(element).color')
            assert operator_color != base_color
            punctuation_color = page.locator('#ai-highlight .syntax-punctuation').first.evaluate('(element) => getComputedStyle(element).color')
            assert punctuation_color != base_color
            page.locator('.ai-test-inputs summary').click()
            page.locator('#ai-input').fill('[3]')
            page.locator('#ai-expected').fill('6')
            page.locator('#ai-compare').check()
            page.locator('#ai-run').click()
            expect(page.locator('#ai-local-result')).to_contain_text('与你填写的预期一致', timeout=25000)
            page.locator('#ai-code-editor').fill('def solve(x):\n    return (')
            page.locator('#ai-run').click()
            expect(page.locator('#ai-local-result')).to_contain_text('语法错误', timeout=25000)
            expect(page.locator('#ai-line-numbers .ai-error-gutter')).to_have_text('2')
            expect(page.locator('#ai-highlight .ai-error-line')).to_have_count(1)
            page.locator('#ai-code-editor').fill(mock_record['answer_code'])
            expect(page.locator('#ai-line-numbers .ai-error-gutter')).to_have_count(0)
            expect(page.locator('#ai-highlight .ai-error-line')).to_have_count(0)
            stale_runs = []
            page.route('**/api/scratchpad', lambda route: stale_runs.append(route))
            page.locator('#ai-run').click()
            page.wait_for_timeout(50)
            assert len(stale_runs) == 1
            page.locator('#ai-code-editor').fill('def solve(x):\n    return x * 3')
            expect(page.locator('#ai-local-result')).to_contain_text('测试条件或代码已修改，请重新本地运行。')
            ai_response(stale_runs[0], {'status': 'executed', 'cases': [{'actual': 'STALE MARKER'}]})
            page.wait_for_timeout(100)
            expect(page.locator('#ai-local-result')).not_to_contain_text('STALE MARKER')
            expect(page.locator('#ai-local-result')).to_contain_text('测试条件或代码已修改，请重新本地运行。')
            page.unroute('**/api/scratchpad')
            page.locator('#ai-code-editor').fill(mock_record['answer_code'])
            page.reload()
            expect(page.locator('#ai-code-editor')).to_have_value(mock_record['answer_code'])
            ai_drafts = page.evaluate('JSON.parse(localStorage.getItem("pystep.ai.workspace.v1")).drafts')
            assert ai_drafts[0]['initialCode'] == mock_record['initial_code']
            assert ai_drafts[0]['englishPrompt'] == mock_record['english_prompt']
            assert ai_drafts[0]['mode'] == 'function'
            expect(page.locator('.ai-editor-filebar')).to_contain_text('solve 函数')
            assert [item['name'] for item in ai_drafts[0]['files']] == ['main.py', 'main_test.py']
            # Multi-file run: main_test.py imports the solution and prints a value.
            page.locator('[data-ai-file="1"] .ai-file-name').click()
            page.locator('#ai-code-editor').fill('from main import solve\nprint(solve(3))\n')
            page.locator('[data-ai-file="0"] .ai-file-name').click()
            expect(page.locator('#ai-code-editor')).to_have_value(mock_record['answer_code'])
            page.locator('#ai-run').click()
            expect(page.locator('#ai-local-result')).to_contain_text('退出码 0', timeout=25000)
            expect(page.locator('#ai-local-result')).to_contain_text('6')
            page.locator('[data-ai-tab="translation"]').click()
            page.locator('#ai-translate').click()
            expect(page.locator('.ai-readable')).to_contain_text(mock_record['chinese_translation'])
            page.locator('[data-ai-tab="hints"]').click()
            page.locator('#ai-hint').click()
            expect(page.locator('.ai-hint')).to_contain_text('先考虑 x 与 2 的关系。')
            page.locator('#ai-submit').click()
            expect(page.locator('#ai-eval-result')).to_contain_text('AI 评估通过')
            expect(page.locator('#ai-solved-select option')).to_have_count(2)
            assert [name for name, _ in ai_requests] == ['translate', 'hint', 'evaluate']
            assert ai_requests[-1][1]['initial_code'] == mock_record['initial_code']
            assert ai_requests[-1][1]['answer_code'] == mock_record['answer_code']
            assert ai_requests[-1][1]['test_code'] == 'from main import solve\nprint(solve(3))\n'
            assert [item['name'] for item in ai_requests[-1][1]['files']] == ['main.py', 'main_test.py']
            page.locator('#ask-toggle').click()
            expect(page.locator('#ask-panel')).to_be_visible()
            assert page.locator('#ask-toggle').get_attribute('aria-expanded') == 'true'
            assert page.evaluate("getComputedStyle(document.querySelector('#ask-dock')).position") == 'fixed'
            page.locator('#ask-input').fill('这里为什么用 f-string？')
            page.locator('#ask-send').click()
            expect(page.locator('#ask-answer')).to_contain_text('f-string')
            expect(page.locator('#ask-answer strong')).to_have_text('f-string')
            expect(page.locator('#ask-answer code')).to_have_text('f"{x}"')
            expect(page.locator('#ask-answer li')).to_have_count(2)
            expect(page.locator('.ask-turn.user')).to_contain_text('这里为什么用 f-string？')
            assert ask_requests[-1]['question'] == '这里为什么用 f-string？'
            assert ask_requests[-1]['context']['code'].startswith('def solve')
            assert ask_requests[-1]['context']['file'] == 'main.py'
            expect(page.locator('#ask-history-count')).to_have_text('1')
            page.locator('#ask-context-scope').select_option('prompt')
            page.locator('#ask-input').fill('只带题目上下文')
            page.locator('#ask-send').click()
            expect(page.locator('#ask-answer')).to_be_visible()
            assert 'code' not in ask_requests[-1].get('context', {})
            assert ask_requests[-1]['context']['title']
            assert ask_requests[-1]['conversation'][0]['content'] == '这里为什么用 f-string？'
            page.locator('#ask-include-context').uncheck()
            page.locator('#ask-input').fill('完全不带上下文')
            page.locator('#ask-send').click()
            expect(page.locator('#ask-answer')).to_be_visible()
            assert 'context' not in ask_requests[-1]
            assert any(message['content'] == '只带题目上下文'
                       for message in ask_requests[-1]['conversation'])
            expect(page.locator('#ask-history-count')).to_have_text('3')
            page.locator('#ask-history-toggle').click()
            expect(page.locator('#ask-history-panel')).to_be_visible()
            expect(page.locator('.ask-history-item')).to_have_count(3)
            page.locator('.ask-history-load').first.click()
            expect(page.locator('#ask-history-panel')).to_be_hidden()
            expect(page.locator('#ask-answer')).to_contain_text('完全不带上下文')
            expect(page.locator('#ask-input')).to_have_value('')
            page.locator('#ask-new').click()
            expect(page.locator('#ask-answer')).to_be_hidden()
            page.locator('#ask-close').click()
            expect(page.locator('#ask-panel')).to_be_hidden()
            page.locator('#ai-solved-select').select_option(mock_record_id)
            page.locator('#ai-open-solved').click()
            expect(page.locator('.ai-saved-answer')).to_contain_text('return x * 2')
            expect(page.locator('#ai-prompt-formatted h3').first).to_contain_text('Requirements')
            expect(page.locator('.ai-problem-content')).to_contain_text(mock_record['initial_code'])
            page.locator('#ai-close-record').click()
            completion_prefix = 'def solve(x):\n    ret'
            page.locator('#ai-code-editor').fill(completion_prefix)
            expect(page.locator('#ai-completions')).to_be_visible()
            expect(page.locator('#ai-completions [role="option"]').first).to_contain_text('return')
            page.locator('#ai-code-editor').press('Tab')
            expect(page.locator('#ai-code-editor')).to_have_value('def solve(x):\n    return')
            page.locator('#ai-code-editor').fill(completion_prefix)
            expect(page.locator('#ai-completions')).to_be_visible()
            page.locator('#ai-code-editor').press('Enter')
            expect(page.locator('#ai-code-editor')).to_have_value('def solve(x):\n    return')
            page.locator('#ai-code-editor').fill(completion_prefix)
            expect(page.locator('#ai-completions')).to_be_visible()
            page.locator('#ai-code-editor').press('Escape')
            expect(page.locator('#ai-completions')).to_be_hidden()
            expect(page.locator('#ai-code-editor')).to_have_value(completion_prefix)
            page.locator('#ai-code-editor').fill(mock_record['answer_code'])
            original_draft_id = page.locator('#ai-draft-select').input_value()
            leading_newline_code = '\n\nprint(1)\n'
            page.locator('#ai-new').click()
            page.locator('#ai-english-input').fill('Whitespace preservation')
            page.locator('#ai-original-input').fill(leading_newline_code)
            page.locator('#ai-language').select_option('python')
            page.locator('#ai-mode').select_option('stdin')
            page.locator('#ai-start').click()
            expect(page.locator('#ai-code-editor')).to_have_value(leading_newline_code)
            whitespace_draft_id = page.locator('#ai-draft-select').input_value()
            page.reload()
            expect(page.locator('#ai-code-editor')).to_have_value(leading_newline_code)
            exact_initial = page.evaluate('''id => JSON.parse(localStorage.getItem("pystep.ai.workspace.v1"))
                .drafts.find(draft => draft.id === id).initialCode''', whitespace_draft_id)
            assert exact_initial == leading_newline_code
            page.locator('#ai-draft-select').select_option(original_draft_id)
            expect(page.locator('#ai-code-editor')).to_have_value(mock_record['answer_code'])
            page.locator('#ai-solve').click()
            expect(page.locator('#ai-code-editor')).to_have_value('def solve(x):\n    return x + x\n')
            expect(page.locator('#ai-local-result')).to_contain_text('AI 已把答案填入 main.py')
            expect(page.locator('.ai-assisted-tag')).to_be_visible()
            assert solve_requests[-1]['current_code'] == mock_record['answer_code']
            assert solve_requests[-1]['initial_code'] == mock_record['initial_code']
            assert solve_requests[-1]['solution_file'] == 'main.py'
            page.locator('#ai-code-editor').fill(mock_record['answer_code'])
            page.screenshot(path=str(ARTIFACTS / 'ai-workbench.png'), full_page=True)

            play_state = page.evaluate('JSON.parse(localStorage.getItem("pystep.play.v1"))')
            assert play_state['quests'] == {'solve': True, 'run': True, 'ask': True}, play_state
            navigate('home', '.home-credit')
            expect(page.locator('#nav-total')).to_have_text(str(len(server.problems)))
            expect(page.locator('.home-credit')).to_have_text('Contributed by ksy')
            assert state()['notes']['1'] == '旧版笔记'
            expect(page.locator('#daily-card')).to_be_visible()
            expect(page.locator('.dash-continue')).to_be_visible()
            expect(page.locator('.dash-daily')).to_be_visible()
            expect(page.locator('.dash-weekly')).to_be_visible()
            expect(page.locator('.difficulty-strip')).to_be_visible()
            assert page.evaluate("document.documentElement.classList.contains('motion-ready')")
            assert page.locator('.ambient-layer').count() == 1
            assert page.locator('.scroll-progress').count() == 1

            page.locator('#api-key-chip').click()
            expect(page.locator('#ai-key-dialog')).to_be_visible()
            page.fill('#ai-key-input', 'sk-test-ui-only')
            page.route('**/api/ai/key', lambda route: route.fulfill(
                status=200, content_type='application/json', body=json.dumps({'configured': True})))
            page.locator('#ai-key-save').click()
            expect(page.locator('#ai-key-message')).to_contain_text('已保存到本机')
            page.unroute('**/api/ai/key')
            page.locator('#ai-key-close').click()
            expect(page.locator('#ai-key-dialog')).to_be_hidden()

            page.locator('#ask-toggle').click()
            expect(page.locator('#ask-panel')).to_be_visible()
            before_width = page.locator('#ask-panel').bounding_box()['width']
            resizer = page.locator('#ask-resizer').bounding_box()
            page.mouse.move(resizer['x'] + 6, resizer['y'] + 6)
            page.mouse.down()
            page.mouse.move(resizer['x'] + 76, resizer['y'] - 34, steps=6)
            page.mouse.up()
            page.wait_for_timeout(200)
            assert page.locator('#ask-panel').bounding_box()['width'] > before_width + 30
            ask_size = page.evaluate("JSON.parse(localStorage.getItem('pystep.askbox.v1'))")
            assert ask_size['width'] > before_width + 30
            page.locator('#ask-close').click()

            page.locator('.dash-daily .button').click()
            page.wait_for_selector('#code-editor')
            expect(page.locator('.daily-tag')).to_be_visible()
            navigate('home', '.home-credit')
            expect(page.locator('#play-badge')).to_have_text('3/3')
            before_xp = page.evaluate('window.PyStepAdventure.getStatus().xp')
            page.locator('#daily-card [data-play-action="chest"]').click()
            expect(page.locator('#play-badge')).to_have_text('✓')
            play_after = page.evaluate('JSON.parse(localStorage.getItem("pystep.play.v1"))')
            assert play_after['chest'] is True
            assert page.evaluate('window.PyStepAdventure.getStatus().xp') >= before_xp + 60
            page.locator('#play-trigger').click()
            expect(page.locator('#play-dialog')).to_be_visible()
            page.locator('[data-play-tab="quiz"]').click()
            page.locator('[data-play-action="quiz-start"]').click()
            expect(page.locator('.quiz-question')).to_be_visible()
            page.locator('.quiz-option').first.click()
            expect(page.locator('.quiz-feedback')).to_be_visible()
            page.locator('[data-play-tab="achievements"]').click()
            expect(page.locator('.achievement')).to_have_count(10)
            page.locator('[data-play-action="close"]').click()
            page.keyboard.type('pystep')
            for key in ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']:
                page.keyboard.press(key)
            page.wait_for_timeout(250)
            expect(page.locator('.egg-dragon')).to_be_visible()
            page.locator('[data-egg="star"]').click()
            page.wait_for_timeout(350)
            eggs = page.evaluate('JSON.parse(localStorage.getItem("pystep.play.v1")).eggs')
            assert eggs == {'konami': True, 'name': True, 'star': True}, eggs
            page.locator('#play-trigger').click()
            page.locator('[data-play-tab="achievements"]').click()
            expect(page.locator('.achievement')).to_have_count(10)
            page.locator('[data-play-action="close"]').click()
            page.screenshot(path=str(ARTIFACTS / 'daily-rewards.png'), full_page=False)
            page.screenshot(path=str(ARTIFACTS / 'home.png'), full_page=True)
            navigate('roadmap', '.stage-card')
            page.screenshot(path=str(ARTIFACTS / 'roadmap.png'), full_page=True)

            navigate('problems', '#problem-list')
            expect(page.locator('.catalog-continue')).to_be_visible()
            expect(page.locator('.catalog-daily')).to_be_visible()
            expect(page.locator('#result-count')).to_contain_text('共 420 道练习')
            expect(page.locator('.chapter-progress')).to_have_count(len({p['chapter'] for p in server.problems}) + 1)
            expect(page.locator('.problem-row')).to_have_count(len(server.problems))
            page.locator('#filter-sort').select_option('difficulty')

            navigate('mybank', '.bank-layout')
            expect(page.locator('.page-heading h1')).to_have_text('我的题库')
            expect(page.locator('#bank-open-folder')).to_be_visible()
            page.fill('#bank-folder-name', '回归测试文件夹')
            page.locator('#bank-folder-form button').click()
            expect(page.locator('.bank-folder', has_text='回归测试文件夹')).to_be_visible()
            if page.locator('.bank-item').count():
                page.locator('[data-bank-open]').first.click()
                expect(page.locator('.ai-record-label')).to_be_visible()
            navigate('scratch', '#scratch-code')
            page.locator('#scratch-code').fill('print("scratch bench works")\n')
            page.locator('#scratch-run').click()
            expect(page.locator('#scratch-result')).to_contain_text('scratch bench works')

            navigate('notebook', '#notebook-topic')
            page.fill('#notebook-topic', '列表基础')
            page.fill('#notebook-points', '列表创建\n索引与切片')
            notebook_body = {
                'filename': '知识点-列表基础.ipynb', 'title': '列表基础',
                'summary': '学会创建和切分列表。', 'cell_count': 2,
                'notebook': {'cells': [
                    {'cell_type': 'markdown', 'metadata': {}, 'source': ['# 列表基础\n']},
                    {'cell_type': 'code', 'metadata': {}, 'execution_count': None,
                     'outputs': [], 'source': ['nums = [1, 2, 3]\n']}],
                    'metadata': {}, 'nbformat': 4, 'nbformat_minor': 5}}
            page.route('**/api/ai/notebook', lambda route: route.fulfill(
                status=200, content_type='application/json', body=json.dumps(notebook_body)))
            page.locator('#notebook-generate').click()
            expect(page.locator('#notebook-preview')).to_contain_text('列表基础')
            expect(page.locator('#notebook-download')).to_be_visible()
            page.unroute('**/api/ai/notebook')

            navigate('problem/1', '#code-editor')
            expect(page.locator('#code-editor')).to_have_value(server.problem_map[1]['solution'])
            page.locator('#code-editor').fill('answer = "中文"\n')
            assert '中文' not in page.locator('#code-editor').input_value()
            page.locator('.editor-tools .code-english-toggle input').uncheck()
            page.locator('#code-editor').fill('answer = "中文"\n')
            assert '中文' in page.locator('#code-editor').input_value()
            page.locator('.editor-tools .code-english-toggle input').check()
            page.locator('#code-editor').fill(server.problem_map[1]['solution'])
            page.locator('#toolbar-ask').click() if page.locator('#ask-panel').is_hidden() else None
            expect(page.locator('#ask-panel')).to_be_visible()
            page.locator('#ask-close').click()
            submit('def solve(:\n    pass')
            expect(page.locator('#result-body')).to_contain_text('第 1 行')
            submit(server.problem_map[1]['solution'])
            expect(page.locator('.result-summary')).to_contain_text('全部通过')
            assert len(state()['submissions']) == 2
            page.locator('#toolbar-trace').click()
            expect(page.locator('.trace-controls')).to_be_visible(timeout=25000)
            assert len(state()['submissions']) == 2
            page.locator('[data-trace-step]').last.click()
            expect(page.locator('.trace-controls b')).to_contain_text('第 2 /')
            page.locator('[data-result-tab="tests"]').click()
            expect(page.locator('#result-body')).to_contain_text('不计入完成')
            page.locator('[data-result-tab="trace"]').click()
            page.locator('[data-action="font-larger"]').click()
            assert state()['settings']['fontSize'] == 15
            page.locator('[data-action="focus-editor"]').click()
            expect(page.locator('body')).to_have_class(__import__('re').compile('.*editor-focus.*'))
            page.keyboard.press('Escape')
            page.locator('#editor-split').fill('50')
            assert state()['settings']['split'] == 50
            page.locator('#problem-split').focus()
            page.keyboard.press('ArrowRight')
            assert state()['settings']['split'] == 52
            page.screenshot(path=str(ARTIFACTS / 'workbench.png'), full_page=True)

            page.locator('#code-editor').fill('# changed draft')
            navigate('history?problem=1', '.history-card')
            page.locator('.history-card').first.locator('summary').click()
            page.locator('[data-restore]').first.click()
            expect(page.locator('#code-editor')).to_have_value(server.problem_map[1]['solution'])

            navigate('problem/361', '#code-editor')
            page.locator('#code-editor').fill(server.problem_map[361]['solution'])
            page.locator('#custom-enabled').check()
            page.locator('#custom-args').fill(server.problem_map[361]['examples'][0]['stdin'])
            page.locator('#toolbar-run').click()
            expect(page.locator('.result-summary')).to_contain_text('自定义运行成功', timeout=25000)
            assert 361 not in state()['accepted']
            submit('import sys\nprint("debug", file=sys.stderr)\n' + server.problem_map[361]['solution'])
            expect(page.locator('.result-summary')).to_contain_text('全部通过')
            expect(page.locator('#result-body')).to_contain_text('debug')
            page.keyboard.press('Control+k')
            page.locator('#command-search').fill('301')
            page.keyboard.press('Enter')
            expect(page).to_have_url(base + '/#problem/301')
            expect(page.locator('#code-editor')).to_be_visible()

            navigate('training', '#training-preset')
            page.locator('#training-preset').select_option('autumn')
            page.locator('#start-training').click()
            expect(page.locator('[data-countdown]').first).to_be_visible()
            session = state()['training']
            assert session['records'] == []
            assert 303 in session['problemIds']
            deadline = session['deadline']
            page.reload()
            expect(page.locator('[data-countdown]').first).to_be_visible()
            assert state()['training']['deadline'] == deadline
            first = session['problemIds'][0]
            navigate(f'problem/{first}', '#code-editor')
            page.locator('[data-tab="solution"]').click()
            assert page.locator('[data-action="reveal-solution"]').count() == 0
            submit(server.problem_map[first]['solution'])
            assert len(state()['training']['records']) == 1
            assert state()['training']['records'][0]['status'] == 'accepted'
            navigate('training', '.session-problems')
            page.locator('[data-action="finish-training"]').click()
            assert state()['training']['status'] == 'finished'
            assert len(state()['training']['records']) == 1
            page.screenshot(path=str(ARTIFACTS / 'training.png'), full_page=True)
            page.evaluate('''key => {
                const s=JSON.parse(localStorage.getItem(key));
                const first=s.training.records[0];
                delete s.training.totals;
                for(let i=0;i<500;i++)s.training.records.push({...first,status:'wrong_answer',passed:0});
                localStorage.setItem(key,JSON.stringify(s));
            }''', KEY)
            page.reload()
            expect(page.locator('.session-stats .stat-number').first).to_have_text(__import__('re').compile(r'^1'))
            expect(page.locator('.session-stats .stat-number').last).to_contain_text('501')
            page.locator('[data-action="new-training"]').click()
            assert state()['training'] is None and len(state()['trainingArchive']) == 1
            summary = state()['trainingArchive'][0]['totals'][str(first)]
            assert summary['accepted'] and summary['independent'] and summary['attempts'] == 501
            assert len(state()['trainingArchive'][0]['records']) == 500
            page.locator('#start-training').click()
            # Simulate returning after a closed-browser session has expired.
            page.evaluate('''key => {
                const s = JSON.parse(localStorage.getItem(key));
                s.training.startedAt = Date.now() - 60000;
                s.training.deadline = Date.now() - 1000;
                localStorage.setItem(key, JSON.stringify(s));
            }''', KEY)
            page.reload()
            expect(page.locator('[data-action="new-training"]')).to_be_visible()
            assert state()['training']['status'] == 'finished'

            # Assistance remains reviewable until the learner starts over.
            navigate('problem/1', '#code-editor')
            page.locator('[data-tab="solution"]').click()
            page.locator('[data-action="reveal-solution"]').click()
            assert state()['assistance']['1'] is True
            page.locator('[data-action="independent-rewrite"]').click()
            expect(page.locator('#code-editor')).to_have_value(server.problem_map[1]['starter'])
            assert state()['assistance']['1'] is False

            # Import a real legacy backup through the file picker flow.
            # A result from the old state must not overwrite the imported state.
            pending = []
            page.route('**/api/run', lambda route: pending.append(route))
            page.locator('#code-editor').fill(server.problem_map[1]['solution'])
            page.locator('#toolbar-submit').click()
            page.wait_for_timeout(50)
            assert len(pending) == 1
            page.locator('#reset-code').click()
            expect(page.locator('#toast')).to_contain_text('请等待本次运行结束')
            expect(page.locator('#code-editor')).to_have_value(server.problem_map[1]['solution'])
            page.locator('#import-file').set_input_files({'name': 'legacy.json', 'mimeType': 'application/json', 'buffer': json.dumps(old_progress).encode()})
            expect(page.locator('#toast')).to_have_text('学习进度已导入。')
            assert state()['notes']['1'] == '旧版笔记'
            assert state()['accepted'] == [1, 303]
            pending[0].fulfill(status=200, content_type='application/json', body=json.dumps({'status': 'accepted', 'passed': 5, 'total': 5, 'cases': [], 'mode': 'submit'}))
            expect(page.locator('#toast')).to_contain_text('本次结果未写入新记录')
            assert state()['attempts']['1']['count'] == 2
            assert state()['submissions'] == []
            page.unroute('**/api/run')

            expect(page.locator('#toast')).not_to_have_class(__import__('re').compile('.*visible.*'), timeout=10000)
            navigate('problem/1', '#code-editor')
            page.locator('#code-editor').fill(server.problem_map[1]['solution'])
            page.locator('#toolbar-submit').click()
            expect(page.locator('.result-summary')).to_be_visible(timeout=30000)
            expect(page.locator('.problem-history')).to_be_visible()
            page.set_viewport_size({'width': 390, 'height': 844})
            for route, selector in [('ai', '#ai-code-editor'), ('home', '.home-credit'), ('roadmap', '.stage-card'),
                                    ('problems', '#problem-list'), ('training', '#training-preset'),
                                    ('history', '.history-list'), ('mybank', '.bank-layout'),
                                    ('scratch', '#scratch-code'), ('notebook', '#notebook-topic'),
                                    ('problem/361', '#code-editor')]:
                navigate(route, selector)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), f'Horizontal overflow: {route}'
                if route == 'ai':
                    page.screenshot(path=str(ARTIFACTS / 'ai-mobile-editor.png'), full_page=True)
                    page.locator('#ai-new').click()
                    expect(page.locator('#ai-english-input')).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Horizontal overflow: new AI question'
                    page.screenshot(path=str(ARTIFACTS / 'ai-mobile.png'), full_page=True)
                if route == 'problem/361':
                    page.screenshot(path=str(ARTIFACTS / 'mobile-workbench.png'), full_page=True)
            assert not errors, '\n'.join(errors)
            context.close()
            browser.close()
            print(f'Browser checks passed: {len(server.problems)} problems, AI workbench, legacy progress, judging, snapshots, timer, import and mobile layout.')
    finally:
        server.shutdown()
        server.server_close()
        thread.join(2)
        ai_data.cleanup()
        if previous_ai_data is None:
            os.environ.pop('PYSTEP_AI_DATA_DIR', None)
        else:
            os.environ['PYSTEP_AI_DATA_DIR'] = previous_ai_data


if __name__ == '__main__':
    main()
