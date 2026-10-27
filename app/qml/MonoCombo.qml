pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls

ComboBox {
    id: control
    readonly property bool menuOpen: popup.visible
    readonly property string workspaceFont: workspace ? workspace.font : "JetBrainsMono Nerd Font"
    implicitHeight: 44
    font.family: control.workspaceFont
    font.pixelSize: 12
    leftPadding: 14
    rightPadding: 35
    contentItem: Text {
        text: control.displayText
        color: control.enabled ? "#c8c8c8" : "#555555"
        font: control.font
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
    background: Rectangle {
        color: "#101010"
        radius: 5
    }
    indicator: Text {
        font.family: control.workspaceFont
        x: control.width - 25
        anchors.verticalCenter: parent.verticalCenter
        text: "⌄"
        color: "#909090"
        font.pixelSize: 15
    }
    delegate: ItemDelegate {
        id: comboOption
        required property var modelData
        required property int index
        width: control.width
        text: typeof modelData === "string" ? modelData : modelData[control.textRole]
        font: control.font
        highlighted: control.highlightedIndex === index
        contentItem: Text {
            text: comboOption.text
            color: "#cccccc"
            font: control.font
            elide: Text.ElideRight
        }
        background: Rectangle {
            color: comboOption.highlighted ? "#242424" : "#111111"
        }
    }
    popup: Popup {
        y: control.height + 4
        width: control.width
        implicitHeight: Math.min(320, contentItem.implicitHeight + 16)
        padding: 8
        background: Rectangle {
            color: "#111111"
            radius: 5
        }
        contentItem: ListView {
            clip: true
            implicitHeight: contentHeight
            model: control.popup.visible ? control.delegateModel : null
            currentIndex: control.highlightedIndex
            ScrollIndicator.vertical: ScrollIndicator {}
        }
    }
}
