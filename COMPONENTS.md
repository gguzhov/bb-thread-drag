# Компоненты

GlyphButton раскрывает проект или ветку. Line объединяет ThreadTitle, ProviderIcon, ThreadStatusGlyph, ThreadActionsContextMenu и ThreadActionsMenu из BB. Для архивации используется штатное подтверждение BB.

Line получает сводку из rowState для текущего треда и свёрнутых потомков. В правой ячейке отметка и анимация совмещаются. Когда нет уведомления и работы, ThreadStatusGlyph показывает черновики, очередь, режим плана и дополнительные значки.
