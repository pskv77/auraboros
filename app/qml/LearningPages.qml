import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ScrollView {
    id: pages
    required property var board
    property var state: board.state
    property var plan: state.draftPlan || null
    property var selectedProvider: ai.data.providers.find(p=>p.id===ai.data.selectedProvider) || {models:[]}
    contentWidth: availableWidth
    contentHeight: content.implicitHeight+150
    clip: true
    ColumnLayout {
        id: content
        width: Math.min(pages.width-120,820)
        x: 60; y: board.section==="welcome" ? 100 : 60
        spacing: 26
        Text { visible: board.section==="welcome"; text: "Знания.\nБез границ."; color: "#eeeeee"; font.pixelSize: 48; lineHeight: 1.2; font.weight: Font.Medium }
        Text { visible: board.section!=="welcome"; text: board.section==="courses" ? "Мои курсы" : board.section==="settings" ? "Подключения" : board.section==="builder" ? (pages.plan ? "Твой маршрут" : "Куда отправимся?") : "Граф знаний"; color: "#dedede"; font.pixelSize: 30; font.weight: Font.Medium }
        Text {
            Layout.fillWidth: true
            text: board.section==="welcome" ? "Подключи свой аккаунт AI, выбери цель — и начни учиться.\nКурсы и история останутся на этом устройстве." : board.section==="settings" ? "Войди через браузер. Затем выбери модель и проверь настоящий ответ." : board.section==="builder" ? (pages.plan ? "Отредактируй темы и цели. Начнём обучение, когда план тебе подойдёт." : "AI предложит план курса. Ты сможешь изменить его перед началом.") : board.section==="knowledge" ? "Граф знаний появится в следующей итерации." : "Открывай уроки, продолжай обсуждения и исследуй суб-уроки."
            color: "#858585"; font.pixelSize: 13; wrapMode: Text.WordWrap; lineHeight: 1.6
        }
        RowLayout {
            visible: board.section==="welcome"
            spacing: 18
            ActionButton { text: "Продолжить с ChatGPT"; primary: true; enabled: !ai.data.busy; onClicked: { board.section="settings";ai.login("openai-codex") } }
            ActionButton { text: "Войти в Claude ↗"; enabled: !ai.data.busy; onClicked: { board.section="settings";ai.login("claude-code") } }
        }
        ActionButton { visible: board.section==="welcome"; text: "Пока осмотреться"; leftPadding: 0; onClicked: ai.skip() }
        Repeater {
            model: board.section==="settings" ? ai.data.providers : []
            delegate: ColumnLayout {
                required property var modelData
                Layout.fillWidth: true; spacing: 12
                Text { text: modelData.name; color: "#d8d8d8"; font.pixelSize: 20 }
                Text { text: modelData.connected ? "Вход сохранён" : "Аккаунт не подключён"; color: "#777777"; font.pixelSize: 11 }
                RowLayout {
                    ActionButton { text: modelData.connected ? "Войти заново ↗" : "Войти через браузер ↗"; enabled: !ai.data.busy; onClicked: ai.login(modelData.id) }
                    ActionButton { visible: modelData.connected; text: "Выйти"; enabled: !ai.data.busy; onClicked: ai.logout(modelData.id) }
                }
                Item { height: 16 }
            }
        }
        AuthPanel { visible: board.section==="settings" && (!!ai.data.auth.message || !!ai.data.auth.promptId); Layout.fillWidth: true }
        Text { visible: board.section==="settings"; text: "МОДЕЛЬ ДЛЯ ОБУЧЕНИЯ"; color: "#686868"; font.pixelSize: 9; font.letterSpacing: 1.2 }
        MonoCombo {
            objectName: "provider-select"
            visible: board.section==="settings"
            Layout.fillWidth: true
            enabled: !ai.data.busy
            model: ai.data.providers; textRole: "name"; valueRole: "id"
            currentIndex: ai.data.providers.findIndex(p=>p.id===ai.data.selectedProvider)
            displayText: currentIndex<0 ? "Выбери провайдера" : currentText
            onActivated: index => { var p=ai.data.providers[index];if(p.models.length) ai.select(p.id,p.models[0].id);else ai.refresh() }
        }
        MonoCombo {
            objectName: "model-select"
            visible: board.section==="settings"
            Layout.fillWidth: true
            enabled: !ai.data.busy
            model: pages.selectedProvider.models; textRole: "name"; valueRole: "id"
            currentIndex: pages.selectedProvider.models.findIndex(m=>m.id===ai.data.selectedModel)
            displayText: currentIndex<0 ? "Список появится после проверки подключений" : currentText
            onActivated: ai.select(ai.data.selectedProvider,currentValue)
        }
        RowLayout {
            visible: board.section==="settings"
            ActionButton { text: "Проверить ответ модели ↗"; primary: true; enabled: ai.data.connected && !ai.data.busy; onClicked: ai.test() }
            ActionButton { text: "Обновить"; enabled: !ai.data.busy; onClicked: ai.refresh() }
            ActionButton { text: "Создать курс ↗"; enabled: ai.data.connected && !ai.data.busy; onClicked: board.section="builder" }
        }
        Text { visible: board.section==="settings" && ai.data.verified; text: "✓ Выбранная модель успешно ответила."; color: "#c2c2c2"; font.pixelSize: 12 }
        Text { visible: board.section==="settings"; Layout.fillWidth: true; text: "Доступ к конкретной модели проверяется настоящим запросом.\nClaude работает через официальный Claude Code; действуют условия и лимиты твоего аккаунта.\n\nДАННЫЕ НА УСТРОЙСТВЕ\n"+storagePath; color: "#656565"; font.pixelSize: 10; wrapMode: Text.WrapAnywhere; lineHeight: 1.6 }
        Repeater {
            model: board.section==="courses" ? state.courses : []
            delegate: ColumnLayout {
                required property var modelData
                Layout.fillWidth: true; spacing: 14
                Text { text: modelData.demo ? "ДЕМОНСТРАЦИОННЫЙ КУРС" : (modelData.type || "КУРС").toUpperCase(); color: "#606060"; font.pixelSize: 9; font.letterSpacing: 1.2 }
                Text { Layout.fillWidth: true; textFormat: Text.PlainText; text: modelData.title; color: "#d8d8d8"; font.pixelSize: 22; wrapMode: Text.WordWrap }
                Text { Layout.fillWidth: true; textFormat: Text.PlainText; text: modelData.goal || ""; color: "#777777"; font.pixelSize: 12; wrapMode: Text.WordWrap; lineHeight: 1.4 }
                Repeater {
                    model: state.spaces.filter(s=>s.course===modelData.id && !s.sublesson)
                    delegate: ActionButton { required property var modelData; text: (modelData.completed ? "✓ " : "· ")+modelData.title+" ↗"; leftPadding: 0; onClicked: { workspace.activate(modelData.id);board.section="space" } }
                }
                Text { visible: state.spaces.some(s=>s.course===modelData.id && s.sublesson); text: "СУБ-УРОКИ"; color: "#606060"; font.pixelSize: 9; topPadding: 8 }
                Repeater {
                    model: state.spaces.filter(s=>s.course===modelData.id && s.sublesson)
                    delegate: ActionButton { required property var modelData; text: "↳ "+modelData.title; leftPadding: 0; onClicked: { workspace.activate(modelData.id);board.section="space" } }
                }
                Item { height: 35 }
            }
        }
        ActionButton { visible: board.section==="courses"; text: "+ Новый курс"; primary: true; onClicked: board.section="builder" }
        TextField { id: courseTitle; visible: board.section==="builder" && !pages.plan; Layout.fillWidth: true; implicitHeight: 50; placeholderText: "Название курса (необязательно)"; color: "#dddddd"; placeholderTextColor: "#666666"; padding: 15; background: Rectangle { color: "#101010"; radius: 5 } }
        TextArea { id: courseGoal; visible: board.section==="builder" && !pages.plan; Layout.fillWidth: true; implicitHeight: 180; placeholderText: "Чему хочешь научиться? Что уже знаешь?"; color: "#dddddd"; placeholderTextColor: "#666666"; padding: 15; wrapMode: TextEdit.Wrap; background: Rectangle { color: "#101010"; radius: 5 } }
        MonoCombo { id: courseType; visible: board.section==="builder" && !pages.plan; Layout.fillWidth: true; model: ["Мастер-класс","Стандартный курс","Глобальный курс"]; currentIndex: 1; enabled: !ai.data.busy }
        ActionButton { visible: board.section==="builder" && !pages.plan; text: "Предложить план ↗"; primary: true; enabled: courseGoal.text.trim().length>0 && !ai.data.busy; onClicked: ai.plan(courseTitle.text,courseGoal.text,courseType.currentText) }
        TextField { visible: board.section==="builder" && !!pages.plan; Layout.fillWidth: true; implicitHeight: 55; text: pages.plan ? pages.plan.title : ""; color: "#dddddd"; padding: 15; font.pixelSize: 19; onTextEdited: ai.renamePlan(text); background: Rectangle { color: "#101010"; radius: 5 } }
        Text { visible: board.section==="builder" && !!pages.plan; Layout.fillWidth: true; textFormat: Text.PlainText; text: pages.plan ? pages.plan.summary : ""; color: "#999999"; wrapMode: Text.WordWrap; font.pixelSize: 13; lineHeight: 1.5 }
        Repeater {
            model: board.section==="builder" && pages.plan ? pages.plan.lessons : []
            delegate: ColumnLayout {
                required property var modelData
                required property int index
                Layout.fillWidth: true; spacing: 10
                Text { text: "УРОК "+(index+1); color: "#686868"; font.pixelSize: 9; topPadding: 12 }
                TextField { Layout.fillWidth: true; implicitHeight: 46; text: modelData.title; color: "#cccccc"; padding: 14; onTextEdited: ai.updatePlan(index,"title",text); background: Rectangle { color: "#101010"; radius: 5 } }
                TextArea { Layout.fillWidth: true; implicitHeight: Math.max(95,contentHeight+28); text: modelData.goal; color: "#a0a0a0"; padding: 14; wrapMode: TextEdit.Wrap; onTextChanged: if(text!==modelData.goal) ai.updatePlan(index,"goal",text); background: Rectangle { color: "#0c0c0c"; radius: 5 } }
            }
        }
        ActionButton { visible: board.section==="builder" && !!pages.plan; text: "Создать курс и открыть первый урок ↗"; primary: true; enabled: !ai.data.busy; onClicked: ai.acceptPlan() }
        Item { height: 40 }
    }
}
