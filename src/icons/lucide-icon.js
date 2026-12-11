import {
    ArrowLeft,
    ArrowRight,
    BookOpen,
    Bug,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Clock,
    Copy,
    Download,
    ExternalLink,
    FileText,
    Image as ImageIcon,
    Languages,
    LoaderCircle,
    Maximize2,
    MessageSquarePlus,
    Minimize2,
    MessageSquareText,
    MoreHorizontal,
    Network,
    NotebookPen,
    Pencil,
    Pin,
    Plus,
    Printer,
    RefreshCw,
    RotateCcw,
    Save,
    Search,
    Settings,
    Share,
    Sparkles,
    Trash2,
    TriangleAlert,
    Type,
    X,
    Zap,
    ZoomIn,
    ZoomOut,
} from 'lucide';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const DEFAULT_ATTRIBUTES = Object.freeze({
    xmlns: SVG_NAMESPACE,
    width: '24',
    height: '24',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
});
const ANNOTATION_LETTER = Object.freeze([
    'path',
    Object.freeze({ d: 'M7 16L12 6L17 16M8.5 13H15.5' }),
]);

export const LUCIDE_ICONS = Object.freeze({
    annotationHighlight: Object.freeze({
        name: 'annotation-highlight',
        nodes: Object.freeze([
            Object.freeze([
                'rect',
                Object.freeze({
                    x: 3,
                    y: 3,
                    width: 18,
                    height: 18,
                    rx: 2,
                    fill: 'currentColor',
                    'fill-opacity': 0.24,
                    stroke: 'none',
                }),
            ]),
            ANNOTATION_LETTER,
        ]),
    }),
    annotationUnderline: Object.freeze({
        name: 'annotation-underline',
        nodes: Object.freeze([
            ANNOTATION_LETTER,
            Object.freeze(['path', Object.freeze({ d: 'M4 20H20' })]),
        ]),
    }),
    arrowLeft: Object.freeze({
        name: 'arrow-left',
        nodes: ArrowLeft,
    }),
    arrowRight: Object.freeze({
        name: 'arrow-right',
        nodes: ArrowRight,
    }),
    bookOpen: Object.freeze({
        name: 'book-open',
        nodes: BookOpen,
    }),
    bug: Object.freeze({
        name: 'bug',
        nodes: Bug,
    }),
    check: Object.freeze({
        name: 'check',
        nodes: Check,
    }),
    chevronDown: Object.freeze({
        name: 'chevron-down',
        nodes: ChevronDown,
    }),
    chevronLeft: Object.freeze({
        name: 'chevron-left',
        nodes: ChevronLeft,
    }),
    chevronRight: Object.freeze({
        name: 'chevron-right',
        nodes: ChevronRight,
    }),
    chevronUp: Object.freeze({
        name: 'chevron-up',
        nodes: ChevronUp,
    }),
    clock: Object.freeze({
        name: 'clock',
        nodes: Clock,
    }),
    copy: Object.freeze({
        name: 'copy',
        nodes: Copy,
    }),
    download: Object.freeze({
        name: 'download',
        nodes: Download,
    }),
    externalLink: Object.freeze({
        name: 'external-link',
        nodes: ExternalLink,
    }),
    fileText: Object.freeze({
        name: 'file-text',
        nodes: FileText,
    }),
    github: Object.freeze({
        name: 'github',
        nodes: Object.freeze([
            Object.freeze([
                'path',
                Object.freeze({
                    d: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
                    fill: 'currentColor',
                    stroke: 'none',
                }),
            ]),
        ]),
    }),
    loaderCircle: Object.freeze({
        name: 'loader-circle',
        nodes: LoaderCircle,
    }),
    image: Object.freeze({
        name: 'image',
        nodes: ImageIcon,
    }),
    maximize2: Object.freeze({
        name: 'maximize-2',
        nodes: Maximize2,
    }),
    minimize2: Object.freeze({
        name: 'minimize-2',
        nodes: Minimize2,
    }),
    languages: Object.freeze({
        name: 'languages',
        nodes: Languages,
    }),
    messageSquareText: Object.freeze({
        name: 'message-square-text',
        nodes: MessageSquareText,
    }),
    notebookPen: Object.freeze({
        name: 'notebook-pen',
        nodes: NotebookPen,
    }),
    pin: Object.freeze({
        name: 'pin',
        nodes: Pin,
    }),
    plus: Object.freeze({
        name: 'plus',
        nodes: Plus,
    }),
    printer: Object.freeze({
        name: 'printer',
        nodes: Printer,
    }),
    mktero: Object.freeze({
        name: 'mktero',
        viewBox: '0 0 16 16',
        nodes: Object.freeze([
            Object.freeze([
                'rect',
                Object.freeze({
                    x: '1.25',
                    y: '2.25',
                    width: '13.5',
                    height: '11.5',
                    rx: '2.25',
                    fill: '#F4F7FC',
                    stroke: '#4072E5',
                    'stroke-width': '1.5',
                }),
            ]),
            Object.freeze([
                'path',
                Object.freeze({
                    d: 'M3.5 10.5V5.75L5.75 8L8 5.75V10.5',
                    stroke: '#4072E5',
                    'stroke-width': '1.45',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                }),
            ]),
            Object.freeze([
                'path',
                Object.freeze({
                    d: 'M11.25 5.75V10.25M9.5 8.5L11.25 10.25L13 8.5',
                    stroke: '#4072E5',
                    'stroke-width': '1.45',
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                }),
            ]),
        ]),
    }),
    messageSquarePlus: Object.freeze({
        name: 'message-square-plus',
        nodes: MessageSquarePlus,
    }),
    moreHorizontal: Object.freeze({
        name: 'more-horizontal',
        nodes: MoreHorizontal,
    }),
    network: Object.freeze({
        name: 'network',
        nodes: Network,
    }),
    pencil: Object.freeze({
        name: 'pencil',
        nodes: Pencil,
    }),
    refreshCw: Object.freeze({
        name: 'refresh-cw',
        nodes: RefreshCw,
    }),
    rotateCcw: Object.freeze({
        name: 'rotate-ccw',
        nodes: RotateCcw,
    }),
    save: Object.freeze({
        name: 'save',
        nodes: Save,
    }),
    search: Object.freeze({
        name: 'search',
        nodes: Search,
    }),
    settings: Object.freeze({
        name: 'settings',
        nodes: Settings,
    }),
    share: Object.freeze({
        name: 'share',
        nodes: Share,
    }),
    sparkles: Object.freeze({
        name: 'sparkles',
        nodes: Sparkles,
    }),
    trash2: Object.freeze({
        name: 'trash-2',
        nodes: Trash2,
    }),
    triangleAlert: Object.freeze({
        name: 'triangle-alert',
        nodes: TriangleAlert,
    }),
    type: Object.freeze({
        name: 'type',
        nodes: Type,
    }),
    x: Object.freeze({
        name: 'x',
        nodes: X,
    }),
    zap: Object.freeze({
        name: 'zap',
        nodes: Zap,
    }),
    zoomIn: Object.freeze({
        name: 'zoom-in',
        nodes: ZoomIn,
    }),
    zoomOut: Object.freeze({
        name: 'zoom-out',
        nodes: ZoomOut,
    }),
});

export function createLucideIcon(
    document,
    icon,
    { className = '', size = 24 } = {}
) {
    const classes = ['lucide', `lucide-${icon.name}`, className]
        .filter(Boolean)
        .join(' ');
    const svg = createSvgElement(document, 'svg', {
        ...DEFAULT_ATTRIBUTES,
        ...(icon.viewBox ? { viewBox: icon.viewBox } : {}),
        width: String(size),
        height: String(size),
        class: classes,
        'data-lucide': icon.name,
        'aria-hidden': 'true',
        focusable: 'false',
    });
    appendIconNodes(document, svg, icon.nodes);
    return svg;
}

function appendIconNodes(document, parent, nodes) {
    for (const [tagName, attributes] of nodes) {
        parent.appendChild(createSvgElement(document, tagName, attributes));
    }
}

function createSvgElement(document, tagName, attributes) {
    const element = document.createElementNS(SVG_NAMESPACE, tagName);
    for (const [name, value] of Object.entries(attributes)) {
        element.setAttribute(name, String(value));
    }
    return element;
}
