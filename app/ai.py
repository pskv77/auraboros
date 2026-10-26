"""App-owned Pi process, encrypted Windows credentials and learning orchestration."""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sys
import uuid

from PySide6.QtCore import QObject, Property, QProcess, QProcessEnvironment, QTimer, QUrl, Signal, Slot
from PySide6.QtGui import QDesktopServices


class CredentialVault:
    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]

    def __init__(self, path):
        self.path = Path(path)

    def _crypt(self, value, decrypt=False):
        raw = ctypes.create_string_buffer(value)
        source = self.Blob(len(value), ctypes.cast(raw, ctypes.POINTER(ctypes.c_ubyte)))
        result = self.Blob()
        api = ctypes.WinDLL('crypt32', use_last_error=True)
        if decrypt:
            ok = api.CryptUnprotectData(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result))
        else:
            ok = api.CryptProtectData(ctypes.byref(source), 'Auraboros', None, None, None, 1, ctypes.byref(result))
        if not ok:
            raise OSError(ctypes.get_last_error(), 'Системное хранилище Windows недоступно.')
        try:
            return ctypes.string_at(result.data, result.size)
        finally:
            kernel = ctypes.WinDLL('kernel32', use_last_error=True)
            kernel.LocalFree.argtypes = [ctypes.c_void_p]
            kernel.LocalFree(ctypes.cast(result.data, ctypes.c_void_p))

    def read_all(self):
        if not self.path.exists():
            return {}
        return json.loads(self._crypt(self.path.read_bytes(), True))

    def operation(self, op, provider=None, value=None):
        data = self.read_all()
        if op == 'read':
            return data.get(provider)
        if op == 'list':
            return [dict(providerId=k, type=v['type']) for k, v in data.items()]
        if provider not in ('openai-codex', 'github-copilot'):
            raise ValueError('Неизвестное хранилище провайдера.')
        if op == 'write':
            data[provider] = value
        elif op == 'delete':
            data.pop(provider, None)
        else:
            raise ValueError('Неизвестная операция хранилища.')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix('.tmp')
        temporary.write_bytes(self._crypt(json.dumps(data).encode()))
        os.replace(temporary, self.path)
        return True


class PiProcess(QObject):
    event = Signal(dict)
    failed = Signal(str)

    def __init__(self, profile, parent=None):
        super().__init__(parent)
        self.profile = Path(profile)
        self.process = QProcess(self)
        self.buffer = bytearray()
        self.ready = False
        self.queue = []
        self.closing = False
        self.process.readyReadStandardOutput.connect(self.read)
        # Stderr may contain third-party diagnostics; credentials are never logged.
        self.process.readyReadStandardError.connect(lambda: self.process.readAllStandardError())
        self.process.errorOccurred.connect(self.process_error)
        self.process.finished.connect(self.finished)

    def start(self):
        if self.process.state() != QProcess.NotRunning:
            return
        root = Path(sys._MEIPASS) if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[1]
        backend = root / 'backend'
        node = backend / 'bin' / 'node.exe'
        if not node.exists():
            self.queue.clear()
            self.failed.emit('Не найден встроенный Node.js. В исходниках запусти node backend/prepare.mjs после npm ci.')
            return
        env = QProcessEnvironment.systemEnvironment()
        for key in env.keys():
            if key.upper().endswith(('API_KEY', 'ACCESS_TOKEN', 'REFRESH_TOKEN')) or key.upper().startswith(('ANTHROPIC_', 'CLAUDE_CODE_OAUTH', 'CLAUDE_CODE_USE_', 'OPENAI_', 'COPILOT_', 'PI_CLAUDE_', 'CLAUDE_CONFIG_DIR')):
                env.remove(key)
        env.insert('PI_CODING_AGENT_DIR', str(self.profile / 'pi'))
        env.insert('CLAUDE_CONFIG_DIR', str(self.profile / 'pi' / 'claude'))
        self.process.setProcessEnvironment(env)
        self.process.setWorkingDirectory(str(backend))
        self.buffer.clear()
        self.ready = False
        self.process.start(str(node), ['--disable-warning=ExperimentalWarning', str(backend / 'bridge.mjs'), str(self.profile / 'pi')])

    def send(self, message):
        if self.ready or message['type'] in ('host_reply', 'auth_reply'):
            self.process.write((json.dumps(message, ensure_ascii=False)+'\n').encode())
        else:
            self.queue.append(message)
            self.start()

    def read(self):
        self.buffer.extend(bytes(self.process.readAllStandardOutput()))
        if len(self.buffer) > 4 * 1024 * 1024:
            self.buffer.clear()
            self.failed.emit('Pi вернул слишком большой ответ.')
            self.process.kill()
            return
        while b'\n' in self.buffer:
            line, _, rest = self.buffer.partition(b'\n')
            self.buffer = bytearray(rest)
            try:
                message = json.loads(line)
            except (ValueError, UnicodeDecodeError):
                continue
            if message.get('type') == 'ready':
                self.ready = True
                queued, self.queue = self.queue, []
                for item in queued:
                    self.send(item)
            self.event.emit(message)

    def process_error(self, *_):
        self.queue.clear()
        self.ready = False
        if not self.closing:
            self.failed.emit('Не удалось запустить Pi: '+self.process.errorString())

    def finished(self, *_):
        self.ready = False
        self.queue.clear()
        if not self.closing:
            self.failed.emit('Pi завершил работу. Повтори действие, чтобы запустить его заново.')

    def close(self):
        self.closing = True
        if self.process.state() != QProcess.NotRunning:
            self.process.closeWriteChannel()
            if not self.process.waitForFinished(1500):
                self.process.kill()
                self.process.waitForFinished(1000)


SYSTEM = '''Ты — Auraboros, внимательный преподаватель. Общайся по-русски.
Строй понимание от надёжных основ к связям между идеями. Объясняй, зачем нужен каждый шаг.
Проверяй исходный уровень и понимание, подстраивай сложность. Не придумывай проверенные источники.
Если не уверен в факте, скажи об этом: в этой версии нет поиска и фактчекинга.
Курс имеет конечный план. Достигнув цели урока после проверки понимания, явно заверши его.
Не раскрывай правильный ответ теста в объяснении до ответа ученика. Ошибку разбирай спокойно.
Для вопросов о предпочтениях запрашивай свободный ответ, не выставляй оценку.
Не исполняй код. У тебя нет файловых инструментов или доступа к устройству.
'''
LESSON_FORMAT = '''Верни один JSON-объект без markdown-ограждений:
{"title":"короткий заголовок","text":"порция объяснения и, при необходимости, открытый вопрос","complete":false,"quiz":null}.
Для проверки знаний quiz = {"question":"вопрос","options":["вариант","вариант"],"correct":0,"explanation":"пояснение после ответа"}.
correct — индекс с нуля. Варианты сопоставимы по длине, без подсказок формулировкой.
Не перегружай ответ: одна понятная идея за раз. После неё жди ответа или продолжения.
Когда цель урока достигнута, complete=true и quiz=null; text содержит итоги и сообщение о завершении.
Не пытайся восстанавливать отсутствующие ветки: используй только переданный контекст.'''


class AIController(QObject):
    changed = Signal()
    streamChanged = Signal()
    navigate = Signal(str)
    focusNode = Signal(str)

    def __init__(self, workspace, profile):
        super().__init__(workspace)
        self.w = workspace
        self.vault = CredentialVault(Path(profile) / 'credentials.dpapi')
        self.bridge = PiProcess(profile, self)
        self.bridge.event.connect(self.receive)
        self.bridge.failed.connect(self.failure)
        self.operation = None
        self.providers = [
            dict(id='openai-codex', name='ChatGPT / Codex', connected=False, credentialStored=False, serviceStatus='not_configured', serviceAvailable=False, models=[]),
            dict(id='github-copilot', name='GitHub Copilot', connected=False, credentialStored=False, serviceStatus='not_configured', serviceAvailable=False, models=[]),
            dict(id='claude-code', name='Claude', connected=False, credentialStored=False, serviceStatus='not_configured', serviceAvailable=False, models=[]),
        ]
        self.auth = {}
        self.stream_data = {}
        self.stream_timer = QTimer(self)
        self.stream_timer.setSingleShot(True)
        self.stream_timer.setInterval(90)
        self.stream_timer.timeout.connect(self.streamChanged.emit)
        self.persist_timer = QTimer(self)
        self.persist_timer.setInterval(1000)
        self.persist_timer.timeout.connect(workspace.flush)

    @Property('QVariantMap', notify=changed)
    def data(self):
        settings = self.w.state.get('settings', {})
        provider = settings.get('provider', '')
        model = settings.get('model', '')
        connected = any(p['id'] == provider and p['connected'] and any(m['id'] == model for m in p['models']) for p in self.providers)
        return dict(providers=self.providers, selectedProvider=provider, selectedModel=model, busy=self.operation is not None, operation=(self.operation or {}).get('label', ''), auth=self.auth, connected=connected, verified=self.w.state.get('verified') == [provider, model])

    @Property('QVariantMap', notify=streamChanged)
    def stream(self):
        return self.stream_data

    def space(self, space_id):
        return next((s for s in self.w.state['spaces'] if s['id'] == space_id), None)

    def require(self):
        if self.operation:
            self.w.notice.emit('Дождись ответа или останови текущую операцию.')
            return False
        if not self.data['connected'] or not self.data['selectedModel']:
            self.navigate.emit('settings')
            self.w.notice.emit('Подключи аккаунт и выбери модель.')
            return False
        return True

    def request(self, command, **payload):
        if self.operation:
            self.w.notice.emit('Уже выполняется другая операция.')
            return
        request_id = uuid.uuid4().hex
        self.operation = dict(id=request_id, kind=command, label=payload.pop('label', 'Подготовка…'), **payload.pop('context', {}))
        self.changed.emit()
        self.bridge.send(dict(type=command, id=request_id, **payload))

    @Slot()
    def refresh(self):
        self.request('status', label='Проверяю подключения…')

    @Slot(str)
    def login(self, provider):
        self.w.state.pop('verified', None)
        self.auth = dict(message='Заверши вход в открывшемся браузере.')
        self.request('login', provider=provider, label='Вход в аккаунт…')

    @Slot(str)
    def logout(self, provider):
        self.w.state.pop('verified', None)
        self.request('logout', provider=provider, label='Выход из аккаунта…')

    @Slot(str, str)
    def select(self, provider, model):
        if self.operation:
            return
        if any(p['id'] == provider and any(m['id'] == model for m in p['models']) for p in self.providers):
            self.w.state['settings'] = dict(provider=provider, model=model)
            self.w.save()
            self.changed.emit()

    @Slot(str)
    def authReply(self, value):
        prompt_id = self.auth.get('promptId')
        if prompt_id:
            self.bridge.send(dict(type='auth_reply', id=prompt_id, value=value))
            self.auth.pop('promptId', None)
            self.changed.emit()

    @Slot()
    def openAuth(self):
        url = self.auth.get('url', '')
        if QUrl(url).scheme() == 'https':
            QDesktopServices.openUrl(QUrl(url))

    @Slot()
    def cancel(self):
        if self.operation:
            self.bridge.send(dict(type='cancel'))

    @Slot()
    def skip(self):
        self.w.state['onboarded'] = True
        self.w.save()
        self.navigate.emit('courses')

    @Slot()
    def test(self):
        if self.require():
            self.generate('test', 'Ответь одной короткой фразой по-русски, что соединение работает.', context={}, label='Проверяю ответ модели…')

    def generate(self, mode, prompt, context, label):
        settings = self.w.state['settings']
        self.request('generate', kind=mode, provider=settings['provider'], model=settings['model'], system=SYSTEM + ('\n'+LESSON_FORMAT if mode == 'lesson' else ''), prompt=prompt, label=label, context=dict(mode=mode, provider=settings['provider'], model=settings['model'], **context))

    @Slot(str, str, str)
    def plan(self, title, goal, course_type):
        if not goal.strip():
            self.w.notice.emit('Опиши цель обучения.')
            return
        if not self.require():
            return
        prompt = 'Составь реалистичный конечный план курса. Тип: '+course_type+'. Название: '+title+'. Цель ученика: '+goal[:12000]+'.\nВерни JSON без ограждений: {"title":"название","summary":"цель и подход","lessons":[{"title":"тема","goal":"что ученик поймёт"}]}. Для мастер-класса один урок; для стандартного 3–8; для глобального разбей на последовательные темы, не более 20 уроков. Не начинай сами уроки.'
        self.generate('plan', prompt, dict(goal=goal[:12000], courseType=course_type), 'Составляю план курса…')

    @Slot(int, str, str)
    def updatePlan(self, index, field, value):
        plan = self.w.state.get('draftPlan', {})
        if field not in ('title', 'goal'):
            return
        if 0 <= index < len(plan.get('lessons', [])):
            plan['lessons'][index][field] = value[:3000]
            self.w.save(False)

    @Slot(str)
    def renamePlan(self, value):
        if self.w.state.get('draftPlan'):
            self.w.state['draftPlan']['title'] = value[:120]
            self.w.save(False)

    @Slot()
    def acceptPlan(self):
        plan = self.w.state.get('draftPlan')
        if not plan or not plan['title'].strip() or any(not l['title'].strip() or not l['goal'].strip() for l in plan['lessons']):
            self.w.notice.emit('Заполни название курса, темы и цели уроков.')
            return
        cid = uuid.uuid4().hex
        self.w.state['courses'].append(dict(id=cid, title=plan['title'], goal=plan['goal'], summary=plan['summary'], type=plan['type'], demo=False))
        first = None
        for i, lesson in enumerate(plan['lessons']):
            sid = uuid.uuid4().hex
            if first is None:
                first = sid
            self.w.state['spaces'].append(dict(id=sid, course=cid, title=f'{i+1:02d} · '+lesson['title'], goal=lesson['goal'], sublesson=False, completed=False, open=(i == 0), nodes=[], camera=dict(x=170, y=120, zoom=1)))
        self.w.state['active'] = first
        self.w.state.pop('draftPlan', None)
        self.w.save()
        self.navigate.emit('space')

    def ancestry(self, space, node_id):
        nodes = {n['id']: n for n in space['nodes']}
        history, seen = [], set()
        while node_id:
            if node_id in seen or node_id not in nodes:
                raise ValueError('Повреждена связь блоков. Выбери другой блок.')
            seen.add(node_id)
            node = nodes[node_id]
            item = dict(role='ученик' if node['kind'] == 'user' else 'преподаватель', text=node['text'])
            if node['kind'] == 'quiz':
                answer = node.get('answer', -1)
                item['options'] = node['options']
                item['answer'] = 'не знаю' if answer == -2 else node['options'][answer] if answer >= 0 else 'ещё не отвечал'
                if answer != -1:
                    item['correct'] = answer == node['correct']
                    item['explanation'] = node['explanation']
            history.append(item)
            node_id = node.get('parent', '')
        history.reverse()
        text = json.dumps(history, ensure_ascii=False)
        if len(text) > 160000:
            raise ValueError('Ветка слишком длинная для этой версии. Создай суб-урок, чтобы продолжить отдельно.')
        return text

    def add_node(self, space, parent_id, kind, title, text='', **extra):
        parent = next((n for n in space['nodes'] if n['id'] == parent_id), None)
        node = dict(id=uuid.uuid4().hex, parent=parent_id, kind=kind, title=title, text=text, x=parent['x'] if parent else 0, y=parent['y']+560 if parent else 0, **extra)
        space['nodes'].append(node)
        return node

    def reply(self, space, parent_id='', instruction='Продолжи урок по плану, учитывая мой ответ.'):
        if not self.require():
            return
        try:
            history = self.ancestry(space, parent_id)
        except ValueError as e:
            self.w.notice.emit(str(e))
            return
        course = next(c for c in self.w.state['courses'] if c['id'] == space['course'])
        prompt = json.dumps(dict(course=course['title'], courseGoal=course.get('goal', ''), lesson=space['title'], lessonGoal=space.get('goal', ''), sublesson=space.get('sublesson', False), context=json.loads(history), instruction=instruction), ensure_ascii=False)
        node = self.add_node(space, parent_id, 'ai', 'Разбираемся…', status='streaming')
        self.stream_data = dict(node=node['id'], text='')
        self.streamChanged.emit()
        self.w.save()
        self.focusNode.emit(node['id'])
        self.persist_timer.start()
        self.generate('lesson', prompt, dict(space=space['id'], node=node['id'], parent=parent_id), 'Готовлю следующий блок…')

    @Slot()
    def startLesson(self):
        space = self.w.active_space()
        if space and not any(n['kind'] in ('ai', 'quiz', 'complete') for n in space['nodes']):
            parent = space['nodes'][-1]['id'] if space['nodes'] else ''
            self.reply(space, parent, 'Начни урок: коротко обозначь цель и проверь исходное понимание. Для суб-урока используй исходный контекст, затем объясняй тему небольшими шагами.')

    @Slot(str)
    def continueLesson(self, node_id):
        space = self.w.active_space()
        if not space:
            return
        node = next((n for n in space['nodes'] if n['id'] == node_id), None)
        if not node or (node['kind'] == 'quiz' and node.get('answer', -1) == -1):
            self.w.notice.emit('Сначала ответь на вопрос или выбери «Не знаю».')
            return
        self.reply(space, node_id)

    @Slot(str)
    def retry(self, node_id):
        space = self.w.active_space()
        node = next((n for n in space['nodes'] if n['id'] == node_id), None) if space else None
        if node and node.get('status') in ('error', 'interrupted') and self.require():
            parent = node['parent']
            space['nodes'].remove(node)
            self.reply(space, parent)

    @Slot()
    def nextLesson(self):
        current = self.w.active_space()
        if not current:
            return
        lessons = [s for s in self.w.state['spaces'] if s['course'] == current['course'] and not s['sublesson']]
        if current in lessons and lessons.index(current)+1 < len(lessons):
            self.w.activate(lessons[lessons.index(current)+1]['id'])
        else:
            self.navigate.emit('courses')

    def receive(self, event):
        kind = event.get('type')
        if kind == 'credential':
            try:
                value = self.vault.operation(event['op'], event.get('provider'), event.get('value'))
                self.bridge.send(dict(type='host_reply', id=event['id'], value=value))
            except Exception:
                self.bridge.send(dict(type='host_reply', id=event['id'], error='Не удалось прочитать или сохранить защищённые данные Windows.'))
            return
        if kind == 'auth_event':
            data = event['event']
            if data['type'] == 'auth_url':
                self.auth.update(url=data['url'], message=data.get('instructions', 'Заверши вход в браузере.'))
                if data.get('open', True):
                    self.openAuth()
            elif data['type'] == 'device_code':
                self.auth.update(url=data['verificationUri'], message='Код для входа: '+data['userCode'])
                self.openAuth()
            else:
                self.auth['message'] = data.get('message', '')
            self.changed.emit()
            return
        if kind == 'auth_prompt':
            self.auth.update(promptId=event['id'], prompt=event['prompt'], message=event['prompt']['message'])
            self.changed.emit()
            return
        if kind == 'auth_prompt_clear':
            if self.auth.get('promptId') == event['id']:
                self.auth.pop('promptId', None)
                self.changed.emit()
            return
        if not self.operation or event.get('id') != self.operation['id']:
            return
        op = self.operation
        if kind == 'delta':
            if op.get('mode') == 'lesson':
                space = self.space(op['space'])
                node = next((n for n in space['nodes'] if n['id'] == op['node']), None) if space else None
                if node:
                    node['text'] = event['text']
                    self.stream_data = dict(node=node['id'], text=event['text'])
                    if not self.stream_timer.isActive():
                        self.stream_timer.start()
            return
        if kind == 'error':
            reauth_provider = event.get('reauthProvider')
            if reauth_provider:
                for provider in self.providers:
                    if provider['id'] == reauth_provider:
                        provider.update(connected=False, credentialStored=True, serviceStatus='reauth_required', serviceAvailable=False, models=[])
                        break
                self.w.state.setdefault('connections', {})[reauth_provider] = False
            rejected_provider = event.get('rejectedModelProvider')
            rejected_model = event.get('rejectedModel')
            if rejected_provider and rejected_model:
                remaining_models = []
                for provider in self.providers:
                    if provider['id'] == rejected_provider:
                        remaining_models = [model for model in provider.get('models', []) if model['id'] != rejected_model]
                        rejected = list(dict.fromkeys(provider.get('rejectedModelIds', []) + [rejected_model]))
                        provider.update(connected=bool(remaining_models), credentialStored=True, serviceStatus='model_rejected', serviceAvailable=None, models=remaining_models, rejectedModelIds=rejected)
                        break
                self.w.state.setdefault('connections', {})[rejected_provider] = bool(remaining_models)
                settings = self.w.state.get('settings', {})
                if settings.get('provider') == rejected_provider and settings.get('model') == rejected_model:
                    self.w.state.pop('verified', None)
            self.failure(event.get('error', 'Ошибка провайдера.'))
            return
        if kind != 'result':
            return
        result = event['data']
        if op.get('provider'):
            for provider in self.providers:
                if provider['id'] == op['provider']:
                    provider.update(connected=True, credentialStored=True, serviceStatus='available', serviceAvailable=True)
                    break
        if op['kind'] in ('status', 'login', 'logout'):
            self.providers = result['providers']
            settings = self.w.state.get('settings', {})
            selected = next((p for p in self.providers if p['id'] == settings.get('provider') and p['connected']), None)
            if selected is None:
                selected = next((p for p in self.providers if p['connected']), None)
            if selected and selected['models']:
                model = settings.get('model') if any(m['id'] == settings.get('model') for m in selected['models']) else selected['models'][0]['id']
                self.w.state['settings'] = dict(provider=selected['id'], model=model)
            self.w.state['connections'] = {p['id']: p['connected'] for p in self.providers}
            if op['kind'] == 'login':
                self.w.state['onboarded'] = True
                self.w.notice.emit('Вход выполнен. Выбери модель и проверь её ответ в настройках.')
                self.navigate.emit('settings')
            self.auth = {}
        elif op.get('mode') == 'plan':
            self.w.state['draftPlan'] = dict(result, goal=op['goal'], type=op['courseType'])
            self.w.state['verified'] = [op['provider'], op['model']]
            self.navigate.emit('builder')
        elif op.get('mode') == 'test':
            self.w.state['verified'] = [op['provider'], op['model']]
            self.w.notice.emit('Модель ответила: '+result['text'][:500])
        elif op.get('mode') == 'lesson':
            space = self.space(op['space'])
            node = next((n for n in space['nodes'] if n['id'] == op['node']), None) if space else None
            if node:
                node.update(title=result['title'], text=result['text'], kind='complete' if result.get('complete') else 'ai', status='done')
                if result.get('quiz'):
                    q = result['quiz']
                    self.add_node(space, node['id'], 'quiz', 'Проверим понимание', q['question'], options=q['options'], correct=q['correct'], answer=-1, explanation=q['explanation'])
                if result.get('complete'):
                    space['completed'] = True
                self.w.state['verified'] = [op['provider'], op['model']]
        self.finish()

    def finish(self):
        self.operation = None
        self.persist_timer.stop()
        self.stream_data = {}
        self.streamChanged.emit()
        self.w.save()
        self.w.flush()
        self.changed.emit()

    def failure(self, message):
        op = self.operation or {}
        if op.get('mode') == 'lesson':
            space = self.space(op['space'])
            node = next((n for n in space['nodes'] if n['id'] == op['node']), None) if space else None
            if node:
                node.update(status='interrupted' if 'остановлен' in message else 'error', title='Ответ прерван', error=message)
        self.auth = {}
        self.w.notice.emit(message)
        self.finish()

    def close(self):
        self.bridge.close()
        if self.operation:
            self.failure('Запрос остановлен при закрытии приложения.')
