# Компоненты

GlyphButton раскрывает проект или ветку. Line объединяет ThreadTitle, ProviderIcon, ThreadStatusGlyph, ThreadActionsContextMenu и ThreadActionsMenu из BB. Для архивации используется штатное подтверждение BB.

Line получает сводку из rowState для текущего треда и свёрнутых потомков. В правой ячейке отметка и анимация совмещаются. Когда нет уведомления и работы, ThreadStatusGlyph показывает черновики, режим плана и дополнительные статичные значки. Для ожидания Line показывает часы с подсказкой о причине.

В project-menu.tsx ProjectMenu открывает действия проекта через DropdownMenu из Radix. FolderActions отвечает за открытие папки и копирование пути. ProjectRename заменяет название полем ввода на время редактирования.
