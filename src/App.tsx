import React from 'react';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { OfflineIndicator } from './components/PWAWidgets';
import { ToolShell } from './components/ToolShell';
import { getCategoryById, getToolById } from './config/toolsRegistry';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AllToolsPage } from './pages/AllToolsPage';
import { LoginPage, ProfilePage } from './pages/AuthAndProfilePages';
import { HomePage } from './pages/HomePage';
import { LegalPage } from './pages/LegalPage';
import { PricingPage } from './pages/PricingPage';
import { AiAssistantWorkspace } from './tools/ai/AiAssistantWorkspace';
import { ExcelWorkspace } from './tools/excel/ExcelWorkspace';
import { GeneralUtilitiesWorkspace } from './tools/general/GeneralUtilitiesWorkspace';
import { ImageWorkspace } from './tools/image/ImageWorkspace';
import { OcrScannerWorkspace } from './tools/ocr/OcrScannerWorkspace';
import { PdfConvertWorkspace } from './tools/pdf/PdfConvertWorkspace';
import { PdfCreateWorkspace } from './tools/pdf/PdfCreateWorkspace';
import { PdfEditorWorkspace } from './tools/pdf/PdfEditorWorkspace';
import { PdfOptimizeAndSecurityWorkspace } from './tools/pdf/PdfOptimizeAndSecurityWorkspace';
import { PdfOrganizeWorkspace } from './tools/pdf/PdfOrganizeWorkspace';
import { PowerPointWorkspace } from './tools/powerpoint/PowerPointWorkspace';
import { WordWorkspace } from './tools/word/WordWorkspace';
import type { ToolDefinition } from './types/platform';

function renderWorkspace(tool: ToolDefinition) {
  switch (tool.workspace) {
    case 'pdf-convert':
      return <PdfConvertWorkspace tool={tool} />;
    case 'pdf-create':
      return <PdfCreateWorkspace tool={tool} />;
    case 'pdf-editor':
      return <PdfEditorWorkspace />;
    case 'pdf-organize':
      return <PdfOrganizeWorkspace tool={tool} />;
    case 'pdf-optimize':
    case 'pdf-security':
      return <PdfOptimizeAndSecurityWorkspace tool={tool} />;
    case 'image-convert':
    case 'image-editor':
    case 'image-info':
      return <ImageWorkspace tool={tool} />;
    case 'word':
      return <WordWorkspace tool={tool} />;
    case 'excel':
      return <ExcelWorkspace tool={tool} />;
    case 'powerpoint':
      return <PowerPointWorkspace tool={tool} />;
    case 'ocr':
      return <OcrScannerWorkspace tool={tool} />;
    case 'general':
      return <GeneralUtilitiesWorkspace tool={tool} />;
    case 'ai':
      return <AiAssistantWorkspace tool={tool} />;
    default:
      return null;
  }
}

const AppRouter: React.FC = () => {
  const { route, navigate, siteConfig } = usePlatform();
  const cleanPath = route.replace(/\/+$/, '') || '/';

  let content: React.ReactNode = null;

  if (cleanPath === '/') {
    content = <HomePage />;
  } else if (cleanPath === '/tools') {
    content = <AllToolsPage />;
  } else if (cleanPath.startsWith('/category/')) {
    const catId = decodeURIComponent(cleanPath.slice('/category/'.length));
    const category = getCategoryById(catId);
    if (category) {
      content = <AllToolsPage initialCategory={category.id} />;
    } else {
      content = <AllToolsPage />;
    }
  } else if (cleanPath.startsWith('/tools/')) {
    const toolId = decodeURIComponent(cleanPath.slice('/tools/'.length));
    const tool = getToolById(toolId);
    const isDisabled = tool && siteConfig.toolOverrides[tool.id]?.enabled === false;
    if (tool && !isDisabled) {
      content = <ToolShell tool={tool}>{renderWorkspace(tool)}</ToolShell>;
    } else {
      content = (
        <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            Tool Not Found
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            The requested utility does not exist or has been disabled by an administrator.
          </p>
          <button
            type="button"
            onClick={() => navigate('/tools')}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            Browse All Tools
          </button>
        </div>
      );
    }
  } else if (cleanPath === '/pricing') {
    content = <PricingPage />;
  } else if (cleanPath === '/login') {
    content = <LoginPage />;
  } else if (cleanPath === '/profile') {
    content = <ProfilePage />;
  } else if (cleanPath === '/admin') {
    content = <AdminDashboardPage />;
  } else if (cleanPath === '/privacy') {
    content = <LegalPage type="privacy" />;
  } else if (cleanPath === '/terms') {
    content = <LegalPage type="terms" />;
  } else {
    content = (
      <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
        <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white">
          Page Not Found
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          The page you are looking for does not exist on {siteConfig.branding.appName}.
        </p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
        >
          Return Home
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-950 dark:text-slate-100">
      <Header />
      <main className="flex-1">{content}</main>
      <Footer />
      <OfflineIndicator />
    </div>
  );
};

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-4 shadow-sm">
            <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Something went wrong
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.hash = '#/';
                window.location.reload();
              }}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              Reload DocuMaster
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <PlatformProvider>
        <AppRouter />
      </PlatformProvider>
    </AppErrorBoundary>
  );
}
