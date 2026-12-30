# iOS Stock Portfolio Tracking App - Comprehensive Technical Blueprint

## Executive Summary

This document provides a comprehensive technical blueprint for developing a **local-first, high-performance iOS stock portfolio tracking application**. The app is designed specifically for AI-driven development, featuring modular architecture, clear separation of concerns, and machine-actionable specifications.

### Core Architectural Pillars

- **AI-Development Centric**: Modular, component-based architecture allowing AI agents to work on features in isolation
- **Local-First & Offline-Ready**: 100% functional without internet using SwiftData for exclusive local storage
- **Fluid & Dynamic UX**: Smooth animations, custom transitions, and meaningful haptic feedback
- **Scalable & Extensible**: Protocol-oriented programming with dependency injection for future growth

## TASK 1: Core Data Models

### PortfolioAsset
**Purpose**: Represents a single asset held by the user

```swift
@Model
class PortfolioAsset {
    var id: UUID = UUID()
    var tickerSymbol: String
    var assetName: String
    var assetType: AssetType // enum: stock, etf, reit
    var market: Market // enum: US, TW
    var currency: String // USD, TWD
    var customTags: [String] = []
    var isActive: Bool = true
    var dateAdded: Date = Date()
    var lastUpdated: Date = Date()
    
    // Relationships
    @Relationship(deleteRule: .cascade) var transactions: [Transaction] = []
    @Relationship(deleteRule: .cascade) var priceHistory: [PriceSnapshot] = []
    
    // Computed Properties
    var totalQuantity: Double { /* calculated from transactions */ }
    var averageCost: Double { /* weighted average cost basis */ }
    var currentValue: Double { /* totalQuantity * currentPrice */ }
    var unrealizedGainLoss: Double { /* currentValue - totalCostBasis */ }
}
```

### Transaction
**Purpose**: Represents a single transaction record

```swift
@Model
class Transaction {
    var id: UUID = UUID()
    var date: Date
    var transactionType: TransactionType // buy, sell, dividend, split, fee
    var quantity: Double
    var pricePerShare: Double
    var fees: Double = 0.0
    var notes: String = ""
    var exchangeRate: Double? // For currency conversion
    
    // Relationships
    var asset: PortfolioAsset?
    
    // Computed Properties
    var totalCost: Double { quantity * pricePerShare + fees }
}
```

### PortfolioSnapshot
**Purpose**: Daily record of portfolio's total value for historical charting

```swift
@Model
class PortfolioSnapshot {
    var id: UUID = UUID()
    var date: Date
    var totalValue: Double
    var baseCurrency: String // TWD or USD
    var realizedGains: Double
    var unrealizedGains: Double
    var cashPosition: Double
    var dividendIncome: Double
    
    // Computed Properties
    var totalReturn: Double { realizedGains + unrealizedGains + dividendIncome }
}
```

## TASK 2: Technical Stack & Architecture

### Language & Framework
- **Language**: Swift 5.10+
- **UI Framework**: SwiftUI (declarative, state-driven, highly dynamic)
- **Local Database**: SwiftData (native, modern, deeply integrated with SwiftUI)
- **Architecture Pattern**: MVVM (clear separation of concerns for AI agent development)
- **Charting Library**: Swift Charts (native, customizable, performant)
- **Dependency Management**: Swift Package Manager

### Architecture Justification

**SwiftUI**: Enables declarative, state-driven UI ideal for dynamic financial interfaces. Perfect for our UX goals of fluid, responsive interactions.

**SwiftData**: Native modern ORM that simplifies the data layer while providing powerful querying and relationship management. Deep SwiftUI integration eliminates boilerplate code.

**MVVM**: Provides clear separation between UI (View), business logic (ViewModel), and data structures (Model). Critical for AI agent development as agents can focus on specific layers independently.

**Swift Charts**: Native framework offering deep customization and performance for financial visualizations. Seamless integration with SwiftUI and accessibility support.

## TASK 3: Feature Implementation Details

### Dashboard View (DashboardView.swift)

#### UI Components
- **Portfolio Value Display**: Large, prominent total value with animated number transitions
- **Performance Summary Card**: Daily change, total return, realized/unrealized gains
- **Holdings List**: Expandable asset list with performance indicators
- **Floating Action Button**: Quick-add transaction with spring animation

#### Implementation Specifics
```swift
struct DashboardView: View {
    @StateObject private var viewModel: DashboardViewModel
    @State private var showingTransactionSheet = false
    
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    // Portfolio value header with animated changes
                    PortfolioSummaryCard(
                        totalValue: viewModel.totalValue,
                        dailyChange: viewModel.dailyChange,
                        totalReturn: viewModel.totalReturn
                    )
                    .transition(.numericText())
                    
                    // Holdings list with staggered animations
                    LazyVStack(spacing: 12) {
                        ForEach(viewModel.holdings.indices, id: \.self) { index in
                            AssetRowView(asset: viewModel.holdings[index])
                                .transition(.opacity.combined(with: .move(edge: .trailing)))
                                .animation(.spring(response: 0.6, dampingFraction: 0.8).delay(Double(index) * 0.1), value: viewModel.holdings)
                        }
                    }
                }
            }
            .refreshable { await viewModel.refreshData() }
            .overlay(alignment: .bottomTrailing) {
                FloatingActionButton {
                    showingTransactionSheet = true
                }
            }
        }
        .sheet(isPresented: $showingTransactionSheet) {
            TransactionEntrySheet()
        }
    }
}
```

### Transaction Entry (TransactionEntrySheet.swift)

#### UI Flow
1. Modal sheet presentation with spring-based transition
2. Ticker search with real-time autocompletion
3. Form fields with intelligent defaults and validation
4. Haptic feedback (.success) on successful submission

#### Key Features
- **Real-time validation** with inline error messages
- **Smart defaults** (date pre-filled to today, last used price)
- **Ticker autocomplete** supporting both US and Taiwan markets
- **Transaction type segmented picker** (Buy/Sell/Dividend)
- **Fee calculator** with percentage or fixed amount options

### Asset Detail View (AssetDetailView.swift)

#### UI Components
- **Seamless transition** using matchedGeometryEffect from dashboard
- **Interactive line chart** showing historical value with scrubbing
- **Performance metrics summary** specific to the asset
- **Transaction history list** with edit capabilities

#### Advanced Features
- **Chart scrubbing** to see historical values at specific dates
- **Performance attribution** showing contribution to total portfolio
- **Dividend timeline** for income-generating assets
- **Comparison overlays** against market benchmarks

### Analytics View (AnalyticsView.swift)

#### Chart Types
1. **Portfolio Value Over Time**: Line/area chart using PortfolioSnapshot data
2. **Asset Allocation**: Interactive donut chart with segment highlighting
3. **Gains/Losses Timeline**: Stacked bar chart (realized vs unrealized)
4. **Performance Metrics**: Cards showing TWR, MWR, Sharpe ratio, volatility

#### Interactivity
- **Tap and hold** charts to see specific data points in popovers
- **Time range picker** (1M, 6M, 1Y, YTD, ALL) with smooth transitions
- **Export functionality** for sharing charts as images
- **Benchmark comparison** overlays (S&P 500, TAIEX)

## TASK 4: API & Data Service Layer

### MarketDataServiceProtocol
```swift
protocol MarketDataServiceProtocol {
    func fetchCurrentPrice(for ticker: String) async throws -> Double
    func fetchHistoricalPrices(for ticker: String, period: TimePeriod) async throws -> [PriceSnapshot]
    func fetchExchangeRate(from: String, to: String) async throws -> Double
    func searchTickers(query: String) async throws -> [TickerSearchResult]
}
```

### Implementation Strategy

#### MockMarketDataService
For UI development and testing with predictable, hardcoded data:
```swift
class MockMarketDataService: MarketDataServiceProtocol {
    func fetchCurrentPrice(for ticker: String) async throws -> Double {
        // Return mock prices based on ticker
        switch ticker {
        case "AAPL": return 175.50
        case "2330.TW": return 520.00
        default: return 100.00
        }
    }
    
    func searchTickers(query: String) async throws -> [TickerSearchResult] {
        // Return mock search results with realistic data
        mockTickerDatabase.filter { $0.symbol.contains(query.uppercased()) }
    }
}
```

#### Production APIs

**Alpha Vantage** (Primary for US markets):
- Robust free tier with 25 requests/day
- Real-time quotes, historical data, technical indicators
- Comprehensive documentation and reliable uptime
- Excellent for prototyping and production use

**Financial Modeling Prep** (Secondary):
- 250 requests/day free tier
- Rich fundamental data and financial statements
- Good complement to Alpha Vantage

**Taiwan Market Considerations**:
- **TWSE OpenAPI**: Official Taiwan stock exchange data
- **Fubon Securities API**: Commercial solution for real-time Taiwan data
- **FinMind API**: Community-driven Taiwan financial data

### Rate Limiting & Caching Strategy
- **Intelligent request batching** to stay within API limits
- **Hierarchical caching** (memory → disk → network)
- **Background refresh** during market hours
- **Offline-first approach** with cached price timestamps

## TASK 5: AI Development Roadmap

### Phase 1: Project Scaffolding & Core Data (Weeks 1-3)

#### Week 1: Project Setup
- Initialize Xcode project with SwiftUI + SwiftData
- Configure clean architecture folder structure
- Set up dependency injection container with protocol-based services
- Configure SwiftLint, testing framework, and CI/CD pipeline

#### Week 2: Data Models
- Implement all SwiftData entities with proper relationships
- Create comprehensive unit tests for data model logic
- Build sample data seeding for development and testing
- Implement data validation and business rule enforcement

#### Week 3: Validation & Testing
- Comprehensive unit test suite for all data operations
- SwiftData relationship and cascade testing
- Migration testing for future schema changes
- Performance benchmarking with large datasets

### Phase 2: Transaction Logic & Persistence (Weeks 3-6)

#### Core Deliverables
- TransactionEntrySheet UI with real-time validation
- TransactionEntryViewModel with comprehensive business logic
- Portfolio calculation engine with all financial metrics
- CSV import/export functionality for data portability

#### Key Features
- **Real-time form validation** with user-friendly error messages
- **Duplicate transaction detection** to prevent data entry errors
- **Advanced portfolio calculations**: TWR, MWR, realized/unrealized gains
- **Transaction audit trail** with full edit history

### Phase 3: Dashboard Implementation (Weeks 6-9)

#### Primary Focus
- DashboardView with animated portfolio summary
- Asset list with performance indicators and smooth scrolling
- Real-time price integration using MockMarketDataService
- Pull-to-refresh functionality with haptic feedback

#### UX Enhancements
- **Staggered animations** for list items appearing
- **Contextual swipe actions** for quick asset operations
- **Loading states and skeleton views** for smooth perceived performance
- **Dark mode support** with semantic color schemes

### Phase 4: API Integration & Real Data (Weeks 8-12)

#### API Implementation
- Alpha Vantage service integration with proper error handling
- Taiwan market data service (TWSE or Fubon APIs)
- Background price update system with intelligent scheduling
- Symbol search with autocomplete for both markets

#### Performance Optimizations
- **Intelligent price caching** with expiration and invalidation
- **Background app refresh** for automatic updates
- **Network monitoring** with offline state handling
- **API usage analytics** to optimize request patterns

### Phase 5: Advanced Visualizations & Analytics (Weeks 11-15)

#### Chart Implementation
- Swift Charts integration for all visualization types
- Interactive chart components with gesture recognition
- Export functionality for sharing performance reports
- Advanced metrics calculations (risk-adjusted returns, benchmarking)

#### Advanced Features
- **Portfolio rebalancing suggestions** based on allocation drift
- **Dividend forecasting** and income planning tools
- **Tax-loss harvesting** identification for optimization
- **Sector allocation analysis** with visual breakdowns

## Architecture Benefits for AI Development

### Modular Design
Each component has well-defined interfaces and minimal dependencies, allowing AI agents to work on features in complete isolation.

### Protocol-Oriented Programming
All services are defined by protocols first, making it trivial to create mocks and test implementations without affecting other components.

### Clear Separation of Concerns
Views handle only UI, ViewModels contain all business logic, and Services manage data operations. This allows AI agents to specialize in specific architectural layers.

### Comprehensive Testing Strategy
Every component includes unit tests, integration tests, and performance benchmarks, providing immediate feedback on implementation quality.

### Documentation-Driven Development
All protocols, public methods, and architectural decisions are thoroughly documented, providing clear guidance for AI implementation.

## Success Metrics

### Technical KPIs
- **App launch time**: < 2 seconds cold start
- **UI responsiveness**: 60fps scrolling and animations
- **Offline functionality**: 100% feature availability without network
- **Data accuracy**: 100% calculation correctness verified by comprehensive tests

### User Experience KPIs
- **Transaction entry time**: < 30 seconds for complete transaction
- **Portfolio refresh speed**: < 3 seconds with visual feedback
- **Chart rendering performance**: < 1 second for complex visualizations
- **Accessibility compliance**: Full VoiceOver and Dynamic Type support

### Development Quality KPIs
- **Test coverage**: > 90% for business logic and calculations
- **Build time**: < 2 minutes for full clean build
- **Code quality**: Zero SwiftLint violations and comprehensive documentation
- **Modularity**: Each feature can be developed and tested independently

This blueprint provides a comprehensive foundation for building a professional-grade iOS portfolio tracking application with AI-driven development in mind. The modular architecture, clear specifications, and detailed implementation guidelines ensure successful development while maintaining code quality and user experience excellence.