pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ScrollView {
    id: pages
    required property var board
    property var workspaceState: pages.board.workspaceState
    property var plan: pages.workspaceState.draftPlan || null
    property var selectedProvider: ai.data.providers.find(p => p.id === ai.data.selectedProvider)
                                   || {

                                       models: []
                                   }
    contentWidth: availableWidth
    contentHeight: content.implicitHeight + 150
    clip: true
    ColumnLayout {
        id: content
        width: Math.min(pages.width - 120, 820)
        x: 60
        y: pages.board.section === "welcome" ? 100 : 60
        spacing: 26
        Text {
            font.family: workspace.font
            visible: pages.board.section === "welcome"
            text: "Знания.\nБез границ."
            color: "#eeeeee"
            font.pixelSize: 48
            lineHeight: 1.2
            font.weight: Font.Medium
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section !== "welcome"
            text: pages.board.section === "courses" ? "Мои курсы" : pages.board.section === "settings"
                                                      ? "Подключения" : pages.board.section
                                                        === "builder" ? (pages.plan
                                                                         ? "Твой маршрут" :
                                                                           "Куда отправимся?") :
                                                                        "Граф знаний"
            color: "#dedede"
            font.pixelSize: 30
            font.weight: Font.Medium
        }
        Text {
            font.family: workspace.font
            Layout.fillWidth: true
            text: pages.board.section === "welcome"
                  ? "Подключи свой аккаунт AI, выбери цель — и начни учиться.\nКурсы и история останутся на этом устройстве." :
                    pages.board.section === "settings"
                    ? "Войди через браузер. Затем выбери модель и проверь настоящий ответ." :
                      pages.board.section === "builder" ? (pages.plan
                                                           ? "Отредактируй темы и цели. Начнём обучение, когда план тебе подойдёт." :
                                                             "AI предложит план курса. Ты сможешь изменить его перед началом.") :
                                                          "Открывай уроки, продолжай обсуждения и исследуй суб-уроки."
            color: "#858585"
            font.pixelSize: 13
            wrapMode: Text.WordWrap
            lineHeight: 1.6
        }
        RowLayout {
            visible: pages.board.section === "welcome"
            spacing: 18
            ActionButton {
                text: "Продолжить с ChatGPT"
                primary: true
                enabled: !ai.data.busy
                onClicked: {
                    pages.board.section = "settings";
                    ai.login("openai-codex");
                }
            }
            ActionButton {
                text: "Войти в Claude ↗"
                enabled: !ai.data.busy
                onClicked: {
                    pages.board.section = "settings";
                    ai.login("claude-code");
                }
            }
        }
        ActionButton {
            visible: pages.board.section === "welcome"
            text: "Пока осмотреться"
            leftPadding: 0
            onClicked: ai.skip()
        }
        Repeater {
            model: pages.board.section === "settings" ? ai.data.providers : []
            delegate: ColumnLayout {
                id: providerEntry
                required property var modelData
                Layout.fillWidth: true
                spacing: 12
                Text {
                    font.family: workspace.font
                    text: providerEntry.modelData.name
                    color: "#d8d8d8"
                    font.pixelSize: 20
                }
                Text {
                    font.family: workspace.font
                    text: providerEntry.modelData.connected ? "Вход сохранён" :
                                                              "Аккаунт не подключён"
                    color: "#777777"
                    font.pixelSize: 11
                }
                RowLayout {
                    ActionButton {
                        text: providerEntry.modelData.connected ? "Войти заново ↗" :
                                                                  "Войти через браузер ↗"
                        enabled: !ai.data.busy
                        onClicked: ai.login(providerEntry.modelData.id)
                    }
                    ActionButton {
                        visible: providerEntry.modelData.connected
                        text: "Выйти"
                        enabled: !ai.data.busy
                        onClicked: ai.logout(providerEntry.modelData.id)
                    }
                }
                Item {
                    height: 16
                }
            }
        }
        AuthPanel {
            visible: pages.board.section === "settings" && (!!ai.data.auth.message || !
                                                            !ai.data.auth.promptId)

            Layout.fillWidth: true
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "settings"
            text: "МОДЕЛЬ ДЛЯ ОБУЧЕНИЯ"
            color: "#686868"
            font.pixelSize: 9
            font.letterSpacing: 1.2
        }
        MonoCombo {
            objectName: "provider-select"
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            enabled: !ai.data.busy
            model: ai.data.providers
            textRole: "name"
            valueRole: "id"
            currentIndex: ai.data.providers.findIndex(p => p.id === ai.data.selectedProvider)
            displayText: currentIndex < 0 ? "Выбери провайдера" : currentText
            onActivated: index => {
                let p = ai.data.providers[index];
                if (p.models.length)
                    ai.select(p.id, p.models[0].id);
                else
                    ai.refresh();
            }
        }
        MonoCombo {
            objectName: "model-select"
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            enabled: !ai.data.busy
            model: pages.selectedProvider.models
            textRole: "name"
            valueRole: "id"
            currentIndex: pages.selectedProvider.models.findIndex(m => m.id
                                                                       === ai.data.selectedModel)
            displayText: currentIndex < 0 ? "Список появится после проверки подключений" :
                                            currentText
            onActivated: ai.select(ai.data.selectedProvider, currentValue)
        }
        RowLayout {
            visible: pages.board.section === "settings"
            ActionButton {
                text: "Проверить ответ модели ↗"
                primary: true
                enabled: ai.data.connected && !ai.data.busy
                onClicked: ai.test()
            }
            ActionButton {
                text: "Обновить"
                enabled: !ai.data.busy
                onClicked: ai.refresh()
            }
            ActionButton {
                text: "Создать курс ↗"
                enabled: ai.data.connected && !ai.data.busy
                onClicked: pages.board.section = "builder"
            }
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "settings"
            text: "ШРИФТ"
            color: "#686868"
            font.pixelSize: 9
            font.letterSpacing: 1.2
            topPadding: 14
        }
        ColumnLayout {
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            spacing: 8
            MonoCombo {
                id: fontChoice
                objectName: "font-select"
                Layout.fillWidth: true
                model: workspace.fonts()
                currentIndex: Math.max(0, fontChoice.model.indexOf(workspace.font))
                displayText: workspace.font
                onActivated: workspace.chooseFont(currentText)
            }
            Text {
                font.family: workspace.font
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Съешь ещё этих мягких булок — ↗ ✦ ⠿ ✓ ✎ ⌄ ⌘ ▤ ◎ □ − × ·"
                color: "#8a8a8a"
                font.pixelSize: 13
                wrapMode: Text.WordWrap
                lineHeight: 1.5
            }
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "settings" && ai.data.verified
            text: "✓ Выбранная модель успешно ответила."
            color: "#c2c2c2"
            font.pixelSize: 12
        }
        ActionButton {
            objectName: "check-web-access"
            visible: pages.board.section === "settings"
            text: "Проверить веб-доступ ↗"
            enabled: ai.data.connected && !ai.data.busy
            onClicked: ai.testWeb()
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            text: ai.data.webAccess.available === true
                  ? "✓ Поиск и чтение источников подтверждены для выбранной модели." :
                    "Веб-доступ не подтверждён. " + (ai.data.webAccess.limitation
                                                     || "Проверяется отдельно от обычного ответа модели.")
            color: "#999999"
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            text: "Доступ к конкретной модели проверяется настоящим запросом.\nClaude работает через официальный Claude Code; действуют условия и лимиты твоего аккаунта.\n\nДАННЫЕ НА УСТРОЙСТВЕ\n"
                  + storagePath
            color: "#656565"
            font.pixelSize: 10
            wrapMode: Text.WrapAnywhere
            lineHeight: 1.6
        }
        Repeater {
            model: pages.board.section === "courses" ? pages.workspaceState.courses : []
            delegate: ColumnLayout {
                id: courseEntry
                required property var modelData
                Layout.fillWidth: true
                spacing: 14
                Text {
                    font.family: workspace.font
                    text: courseEntry.modelData.demo ? "ДЕМОНСТРАЦИОННЫЙ КУРС" : (
                                                           courseEntry.modelData.type
                                                           || "КУРС").toUpperCase()
                    color: "#606060"
                    font.pixelSize: 9
                    font.letterSpacing: 1.2
                }
                Text {
                    font.family: workspace.font
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: courseEntry.modelData.title
                    color: "#d8d8d8"
                    font.pixelSize: 22
                    wrapMode: Text.WordWrap
                }
                Text {
                    font.family: workspace.font
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: courseEntry.modelData.goal || ""
                    color: "#777777"
                    font.pixelSize: 12
                    wrapMode: Text.WordWrap
                    lineHeight: 1.4
                }
                Text {
                    font.family: workspace.font
                    visible: !!courseEntry.modelData.adaptationReason
                    Layout.fillWidth: true
                    text: "МАРШРУТ ОБНОВЛЁН\n" + (courseEntry.modelData.adaptationReason || "")
                    textFormat: Text.PlainText
                    color: "#9b9b9b"
                    font.pixelSize: 11
                    wrapMode: Text.WordWrap
                }
                FactCheckPanel {
                    Layout.fillWidth: true
                    records: courseEntry.modelData.factCheck ? [
                                                                   {
                                                                       result: courseEntry.modelData.factCheck
                                                                   }
                                                               ] : []
                    stale: courseEntry.modelData.factCheckStale === true
                }
                Repeater {
                    model: pages.board.lessonsForCourse(courseEntry.modelData.id)
                    delegate: ColumnLayout {
                        id: lessonLink
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 3
                        ActionButton {
                            Layout.fillWidth: true
                            text: (lessonLink.modelData.completed ? "✓ " :
                                                                    lessonLink.modelData.skipped
                                                                    ? "↷ " : "· ")
                                  + lessonLink.modelData.title + " ↗"
                            leftPadding: 0
                            onClicked: {
                                workspace.activate(lessonLink.modelData.id);
                                pages.board.section = "space";
                            }
                        }
                        Text {
                            font.family: workspace.font
                            Layout.fillWidth: true
                            visible: !!lessonLink.modelData.adaptationReason
                            text: (lessonLink.modelData.skipped ? "Пропущен: " : "") + (
                                      lessonLink.modelData.adaptationReason || "")
                            textFormat: Text.PlainText
                            color: "#777777"
                            font.pixelSize: 10
                            wrapMode: Text.WordWrap
                        }
                    }
                }
                Text {
                    font.family: workspace.font
                    visible: pages.workspaceState.spaces.some(s => s.course
                                                                   === courseEntry.modelData.id
                                                                   && s.sublesson)
                    text: "СУБ-УРОКИ"
                    color: "#606060"
                    font.pixelSize: 9
                    topPadding: 8
                }
                Repeater {
                    model: pages.workspaceState.spaces.filter(s => s.course
                                                                   === courseEntry.modelData.id
                                                                   && s.sublesson)
                    delegate: ActionButton {
                        id: sublessonLink
                        required property var modelData
                        text: "↳ " + modelData.title
                        leftPadding: 0
                        onClicked: {
                            workspace.activate(modelData.id);
                            pages.board.section = "space";
                        }
                    }
                }
                Item {
                    height: 35
                }
            }
        }
        ActionButton {
            visible: pages.board.section === "courses"
            text: "+ Новый курс"
            primary: true
            onClicked: pages.board.section = "builder"
        }
        TextField {
            id: courseTitle
            visible: pages.board.section === "builder" && !pages.plan
            Layout.fillWidth: true
            implicitHeight: 50
            placeholderText: "Название курса (необязательно)"
            color: "#dddddd"
            placeholderTextColor: "#666666"
            padding: 15
            background: Rectangle {
                color: "#101010"
                radius: 5
            }
        }
        TextArea {
            id: courseGoal
            visible: pages.board.section === "builder" && !pages.plan
            Layout.fillWidth: true
            implicitHeight: 180
            placeholderText: "Чему хочешь научиться? Что уже знаешь?"
            color: "#dddddd"
            placeholderTextColor: "#666666"
            padding: 15
            wrapMode: TextEdit.Wrap
            background: Rectangle {
                color: "#101010"
                radius: 5
            }
        }
        MonoCombo {
            id: courseType
            visible: pages.board.section === "builder" && !pages.plan
            Layout.fillWidth: true
            model: ["Мастер-класс", "Стандартный курс", "Глобальный курс"]
            currentIndex: 1
            enabled: !ai.data.busy
        }
        ActionButton {
            visible: pages.board.section === "builder" && !pages.plan
            text: "Предложить план ↗"
            primary: true
            enabled: courseGoal.text.trim().length > 0 && !ai.data.busy
            onClicked: ai.plan(courseTitle.text, courseGoal.text, courseType.currentText)
        }
        TextField {
            visible: pages.board.section === "builder" && !!pages.plan
            Layout.fillWidth: true
            implicitHeight: 55
            text: pages.plan ? pages.plan.title : ""
            color: "#dddddd"
            padding: 15
            font.pixelSize: 19
            onTextEdited: ai.renamePlan(text)
            background: Rectangle {
                color: "#101010"
                radius: 5
            }
        }
        Text {
            font.family: workspace.font
            visible: pages.board.section === "builder" && !!pages.plan
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: pages.plan ? pages.plan.summary : ""
            color: "#999999"
            wrapMode: Text.WordWrap
            font.pixelSize: 13
            lineHeight: 1.5
        }
        Repeater {
            model: pages.board.section === "builder" && pages.plan ? pages.plan.lessons : []
            delegate: ColumnLayout {
                id: planEntry
                required property var modelData
                required property int index
                Layout.fillWidth: true
                spacing: 10
                Text {
                    font.family: workspace.font
                    text: "УРОК " + (planEntry.index + 1)
                    color: "#686868"
                    font.pixelSize: 9
                    topPadding: 12
                }
                TextField {
                    Layout.fillWidth: true
                    implicitHeight: 46
                    text: planEntry.modelData.title
                    color: "#cccccc"
                    padding: 14
                    onTextEdited: ai.updatePlan(planEntry.index, "title", text)
                    background: Rectangle {
                        color: "#101010"
                        radius: 5
                    }
                }
                TextArea {
                    Layout.fillWidth: true
                    implicitHeight: Math.max(95, contentHeight + 28)
                    text: planEntry.modelData.goal
                    color: "#a0a0a0"
                    padding: 14
                    wrapMode: TextEdit.Wrap
                    onTextChanged: if (text !== planEntry.modelData.goal)
                                       ai.updatePlan(planEntry.index, "goal", text)
                    background: Rectangle {
                        color: "#0c0c0c"
                        radius: 5
                    }
                }
            }
        }
        ActionButton {
            visible: pages.board.section === "builder" && !!pages.plan
            text: "Создать курс и открыть первый урок ↗"
            primary: true
            enabled: !ai.data.busy
            onClicked: ai.acceptPlan()
        }
        FactCheckPanel {
            visible: pages.board.section === "builder" && !!pages.plan
            Layout.fillWidth: true
            records: pages.plan && pages.plan.factCheck ? [
                                                              {
                                                                  result: pages.plan.factCheck
                                                              }
                                                          ] : []
            stale: !!pages.plan && pages.plan.factCheckStale === true
        }
        Item {
            height: 40
        }
    }
}
