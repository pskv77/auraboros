pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ScrollView {
    id: pages
    objectName: "learning-scroll"
    required property var board
    readonly property var controller: pages.board.aiController
    readonly property var aiData: pages.board.aiData
    readonly property var workspaceController: pages.board.workspaceController
    readonly property string workspaceFont: pages.board.workspaceFont
    property var workspaceState: pages.board.workspaceState
    property var plan: pages.workspaceState.draftPlan || null
    property var selectedProvider: pages.aiData.providers.find(p => p.id
                                                                    === pages.aiData.selectedProvider)
                                   || {
                                       models: []
                                   }
    readonly property var catalogData: pages.selectedProvider.catalog || ({})
    readonly property var paidConfirmationData: pages.aiData.paidConfirmation || ({})
    readonly property bool pricingConfirmationRequired: pages.aiData.pricingConfirmationRequired
                                                        === true
    property var selectedModelData: pages.selectedProvider.models.find(m => m.id
                                                                            === pages.aiData.selectedModel)
                                    || null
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
            font.family: pages.workspaceFont
            visible: pages.board.section === "welcome"
            text: "Знания.\nБез границ."
            color: "#eeeeee"
            font.pixelSize: 48
            lineHeight: 1.2
            font.weight: Font.Medium
        }
        Text {
            font.family: pages.workspaceFont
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
            font.family: pages.workspaceFont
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
                enabled: !pages.aiData.busy
                onClicked: {
                    pages.board.section = "settings";
                    pages.controller.login("openai-codex");
                }
            }
            ActionButton {
                text: "Войти в Claude ↗"
                enabled: !pages.aiData.busy
                onClicked: {
                    pages.board.section = "settings";
                    pages.controller.login("claude-code");
                }
            }
            ActionButton {
                text: "OpenRouter ↗"
                enabled: !pages.aiData.busy
                onClicked: {
                    pages.board.section = "settings";
                    pages.controller.login("openrouter");
                }
            }
        }
        ActionButton {
            visible: pages.board.section === "welcome"
            text: "Пока осмотреться"
            leftPadding: 0
            onClicked: pages.controller.skip()
        }
        Repeater {
            model: pages.board.section === "settings" ? pages.aiData.providers : []
            delegate: ColumnLayout {
                id: providerEntry
                required property var modelData
                Layout.fillWidth: true
                spacing: 12
                Text {
                    font.family: pages.workspaceFont
                    text: providerEntry.modelData.name
                    color: "#d8d8d8"
                    font.pixelSize: 20
                }
                Text {
                    font.family: pages.workspaceFont
                    text: providerEntry.modelData.serviceStatus === "model_rejected" ? (
                                                                                           providerEntry.modelData.models.length
                                                                                           ? "Вход сохранён · выбранная модель недоступна" :
                                                                                             "Вход сохранён · доступных ручных моделей не осталось") :
                                                                                       providerEntry.modelData.serviceStatus
                                                                                       === "reauth_required"
                                                                                       ? "Требуется повторный вход" :
                                                                                         providerEntry.modelData.serviceStatus
                                                                                         === "refresh_required"
                                                                                         ? "Вход сохранён · токен обновится при запросе" :
                                                                                           providerEntry.modelData.serviceStatus
                                                                                           === "available"
                                                                                           ? "Подключение подтверждено" :
                                                                                             providerEntry.modelData.credentialStored
                                                                                             ? "Вход сохранён · доступ ещё не проверен" :
                                                                                               "Аккаунт не подключён"
                    color: "#777777"
                    font.pixelSize: 11
                }
                Text {
                    objectName: providerEntry.modelData.id === "github-copilot"
                                ? "copilot-restriction" : ""
                    font.family: pages.workspaceFont
                    visible: providerEntry.modelData.id === "github-copilot"
                             && providerEntry.modelData.serviceStatus === "model_rejected"
                    Layout.fillWidth: true
                    text: "GitHub Copilot отклонил выбранную модель. На тарифах Free и Student доступен только автоматический выбор модели, который текущая версия Auraboros не поддерживает. На других тарифах модель также может быть недоступна или ограничена настройками аккаунта. Данные входа сохранены."
                    color: "#a58d6d"
                    font.pixelSize: 11
                    wrapMode: Text.WordWrap
                    lineHeight: 1.4
                }
                RowLayout {
                    ActionButton {
                        text: providerEntry.modelData.credentialStored ? "Войти заново ↗" :
                                                                         "Войти через браузер ↗"
                        enabled: !pages.aiData.busy
                        onClicked: pages.controller.login(providerEntry.modelData.id)
                    }
                    ActionButton {
                        visible: providerEntry.modelData.credentialStored
                        text: "Выйти"
                        enabled: !pages.aiData.busy
                        onClicked: pages.controller.logout(providerEntry.modelData.id)
                    }
                }
                Item {
                    height: 16
                }
            }
        }
        AuthPanel {
            controller: pages.controller
            fontFamily: pages.workspaceFont
            visible: pages.board.section === "settings" && (!!pages.aiData.auth.message || !
                                                            !pages.aiData.auth.promptId)

            Layout.fillWidth: true
        }
        Text {
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.aiData.selectedProvider
                     === "github-copilot" && pages.selectedProvider.serviceStatus
                     !== "model_rejected"
            Layout.fillWidth: true
            text: "Copilot Free и Student поддерживают только Auto. Pi SDK в этой версии Auraboros не поддерживает Auto; ручные модели работают только на аккаунтах, которым GitHub разрешает их выбор."
            color: "#8d806f"
            font.pixelSize: 11
            wrapMode: Text.WordWrap
            lineHeight: 1.4
        }
        Text {
            font.family: pages.workspaceFont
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
            enabled: !pages.aiData.busy
            model: pages.aiData.providers
            textRole: "name"
            valueRole: "id"
            currentIndex: pages.aiData.providers.findIndex(p => p.id
                                                                === pages.aiData.selectedProvider)
            displayText: currentIndex < 0 ? "Выбери провайдера" : currentText
            onActivated: index => {
                let p = pages.aiData.providers[index];
                if (p.id === "openrouter")
                    pages.controller.selectProvider(p.id);
                else if (p.models.length)
                    pages.controller.select(p.id, p.models[0].id);
                else
                    pages.controller.refresh();
            }
        }
        MonoCombo {
            objectName: "model-select"
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            enabled: !pages.aiData.busy && pages.selectedProvider.connected === true
            model: pages.selectedProvider.models
            textRole: pages.selectedProvider.id === "openrouter" ? "label" : "name"
            valueRole: "id"
            currentIndex: pages.selectedProvider.models.findIndex(m => m.id
                                                                       === pages.aiData.selectedModel)
            displayText: !pages.selectedProvider.connected ? "Сначала подключи аккаунт" :
                                                             currentIndex < 0
                                                             ? "Выбери доступную модель" :
                                                               currentText
            onActivated: pages.controller.select(pages.aiData.selectedProvider, currentValue)
        }
        Text {
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.selectedProvider.id
                     === "openrouter" && !!pages.selectedModelData
            Layout.fillWidth: true
            text: pages.selectedModelData ? pages.selectedModelData.id + "\n" + (
                                                pages.selectedModelData.capabilities || []).join(
                                                ", ") + " · " + (pages.selectedModelData.price
                                                                 || "стоимость неизвестна") + (
                                                pages.selectedModelData.contextWindow
                                                ? " · контекст "
                                                  + pages.selectedModelData.contextWindow.toLocaleString(
                                                      ) : "") + (
                                                pages.selectedModelData.reasoningMode
                                                === "required" ? " · reasoning обязателен" : "") :
                                            ""
            textFormat: Text.PlainText
            color: "#858585"
            font.pixelSize: 11
            wrapMode: Text.WordWrap
            lineHeight: 1.4
        }
        Text {
            objectName: "openrouter-catalog-error"
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.selectedProvider.id
                     === "openrouter" && (pages.catalogData.status === "error"
                                          || pages.catalogData.status === "partial"
                                          || pages.catalogData.status === "stale")
            Layout.fillWidth: true
            text: (pages.catalogData.status === "stale"
                   ? "Не удалось обновить каталог; показан сохранённый каталог этого аккаунта. " :
                     pages.catalogData.status === "partial"
                     ? "Каталог моделей обновлён, но сведения о возможностях OpenRouter недоступны. " :
                       "Каталог OpenRouter не удалось обновить; подтверждённый аккаунтный список недоступен. ")
                  + (pages.catalogData.error || "")
            textFormat: Text.PlainText
            color: "#c1a078"
            font.pixelSize: 11
            wrapMode: Text.WordWrap
        }
        Text {
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.selectedProvider.id
                     === "openrouter" && !!pages.catalogData.updatedAt
            Layout.fillWidth: true
            text: "Каталог обновлён: " + (pages.catalogData.updatedAt || "")
            textFormat: Text.PlainText
            color: "#666666"
            font.pixelSize: 10
            wrapMode: Text.WordWrap
        }
        Text {
            objectName: "openrouter-structured-warning"
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.selectedProvider.id
                     === "openrouter" && !!pages.selectedModelData
                     && pages.selectedModelData.structuredOutput === "unsupported"
            Layout.fillWidth: true
            text: "Эта модель не поддерживает response_format: OpenRouter не гарантирует JSON. Модель остаётся доступной, но Auraboros будет строго проверять структуру планов, уроков и тестов; для бесплатной модели возможна одна безопасная попытка исправить формат."
            textFormat: Text.PlainText
            color: "#c1a078"
            font.pixelSize: 11
            wrapMode: Text.WordWrap
        }
        ColumnLayout {
            objectName: "openrouter-price-confirmation"
            property bool confirmationCondition: pages.board.section === "settings"
                                                 && pages.pricingConfirmationRequired
            visible: confirmationCondition
            Layout.fillWidth: true
            spacing: 10
            Text {
                font.family: pages.workspaceFont
                Layout.fillWidth: true
                text: pages.paidConfirmationData.pricing === "paid" ? "Платная модель OpenRouter: "
                                                                      + pages.paidConfirmationData.name
                                                                      + ". " + pages.paidConfirmationData.price
                                                                      + ". Запросы могут расходовать средства аккаунта." :
                                                                      "OpenRouter не предоставил достоверную стоимость модели "
                                                                      + (pages.paidConfirmationData.name
                                                                         || "") + ". Подтверди выбор, только если принимаешь возможные расходы."
                textFormat: Text.PlainText
                color: "#c1a078"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            RowLayout {
                ActionButton {
                    text: "Подтвердить выбор"
                    primary: true
                    enabled: !pages.aiData.busy
                    onClicked: pages.controller.confirmPaidModel()
                }
                ActionButton {
                    text: "Отмена"
                    enabled: !pages.aiData.busy
                    onClicked: pages.controller.cancelPaidModel()
                }
            }
        }
        RowLayout {
            visible: pages.board.section === "settings"
            ActionButton {
                text: "Проверить ответ модели ↗"
                primary: true
                enabled: pages.aiData.connected && !pages.aiData.busy
                onClicked: pages.controller.test()
            }
            ActionButton {
                text: "Обновить"
                enabled: !pages.aiData.busy
                onClicked: pages.controller.refresh()
            }
            ActionButton {
                text: "Создать курс ↗"
                enabled: pages.aiData.connected && !pages.aiData.busy
                onClicked: pages.board.section = "builder"
            }
        }
        Text {
            font.family: pages.workspaceFont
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
                model: pages.workspaceController ? pages.workspaceController.fonts() : []
                currentIndex: Math.max(0, fontChoice.model.indexOf(pages.workspaceFont))
                displayText: pages.workspaceFont
                onActivated: if (pages.workspaceController)
                                 pages.workspaceController.chooseFont(currentText)
            }
            Text {
                font.family: pages.workspaceFont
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
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings" && pages.aiData.verified
            text: "✓ Выбранная модель успешно ответила."
            color: "#c2c2c2"
            font.pixelSize: 12
        }
        ActionButton {
            objectName: "check-web-access"
            visible: pages.board.section === "settings"
            text: "Проверить веб-доступ ↗"
            enabled: pages.aiData.connected && !pages.aiData.busy
            onClicked: pages.controller.testWeb()
        }
        Text {
            font.family: pages.workspaceFont
            visible: pages.board.section === "settings"
            Layout.fillWidth: true
            text: pages.aiData.webAccess.available === true
                  ? "✓ Поиск и чтение источников подтверждены для выбранной модели." :
                    "Веб-доступ не подтверждён. " + (pages.aiData.webAccess.limitation
                                                     || "Проверяется отдельно от обычного ответа модели.")
            color: "#999999"
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }
        Text {
            font.family: pages.workspaceFont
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
                    font.family: pages.workspaceFont
                    text: courseEntry.modelData.demo ? "ДЕМОНСТРАЦИОННЫЙ КУРС" : (
                                                           courseEntry.modelData.type
                                                           || "КУРС").toUpperCase()
                    color: "#606060"
                    font.pixelSize: 9
                    font.letterSpacing: 1.2
                }
                Text {
                    font.family: pages.workspaceFont
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: courseEntry.modelData.title
                    color: "#d8d8d8"
                    font.pixelSize: 22
                    wrapMode: Text.WordWrap
                }
                Text {
                    font.family: pages.workspaceFont
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: courseEntry.modelData.goal || ""
                    color: "#777777"
                    font.pixelSize: 12
                    wrapMode: Text.WordWrap
                    lineHeight: 1.4
                }
                Text {
                    font.family: pages.workspaceFont
                    visible: !!courseEntry.modelData.adaptationReason
                    Layout.fillWidth: true
                    text: "МАРШРУТ ОБНОВЛЁН\n" + (courseEntry.modelData.adaptationReason || "")
                    textFormat: Text.PlainText
                    color: "#9b9b9b"
                    font.pixelSize: 11
                    wrapMode: Text.WordWrap
                }
                FactCheckPanel {
                    board: pages.board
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
                                pages.workspaceController.activate(lessonLink.modelData.id);
                                pages.board.section = "space";
                            }
                        }
                        Text {
                            font.family: pages.workspaceFont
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
                    font.family: pages.workspaceFont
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
                            pages.workspaceController.activate(modelData.id);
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
            enabled: !pages.aiData.busy
        }
        ActionButton {
            visible: pages.board.section === "builder" && !pages.plan
            text: "Предложить план ↗"
            primary: true
            enabled: courseGoal.text.trim().length > 0 && !pages.aiData.busy
            onClicked: pages.controller.plan(courseTitle.text, courseGoal.text,
                                             courseType.currentText)
        }
        TextField {
            visible: pages.board.section === "builder" && !!pages.plan
            Layout.fillWidth: true
            implicitHeight: 55
            text: pages.plan ? pages.plan.title : ""
            color: "#dddddd"
            padding: 15
            font.pixelSize: 19
            onTextEdited: pages.controller.renamePlan(text)
            background: Rectangle {
                color: "#101010"
                radius: 5
            }
        }
        Text {
            font.family: pages.workspaceFont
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
                    font.family: pages.workspaceFont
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
                    onTextEdited: pages.controller.updatePlan(planEntry.index, "title", text)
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
                                       pages.controller.updatePlan(planEntry.index, "goal", text)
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
            enabled: !pages.aiData.busy
            onClicked: pages.controller.acceptPlan()
        }
        FactCheckPanel {
            board: pages.board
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
