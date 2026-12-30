# AI Coding Prompts for iOS Stock Portfolio App Development

## Overview

This document provides comprehensive AI coding prompts designed specifically for GitHub Copilot and other AI-assisted development tools. The prompts are structured according to the 5-phase development roadmap and optimized for creating production-ready iOS code.

## Phase 1: Project Scaffolding & Core Data Models

### Prompt 1.1: Project Setup and Architecture Foundation

```
Act as an expert iOS architect with 10+ years of Swift development experience. Create the initial project structure for a stock portfolio tracking app named "PortfolioTracker".

Requirements:
- iOS 17.0+ target with SwiftUI lifecycle
- SwiftData for local persistence
- MVVM architecture with dependency injection
- Clean folder structure following iOS best practices

Create these files:
1. PortfolioTrackerApp.swift (main app entry point)
2. ContentView.swift (temporary main view)
3. Folder structure: Models/, ViewModels/, Views/, Services/, Utilities/

Include:
- SwiftData import and configuration
- Basic dependency injection container setup
- Error handling infrastructure
- Constants file with app-wide constants

Generate clean, production-ready code with proper documentation.
```

**Expected Output**: Complete Xcode project setup with proper architecture foundation

### Prompt 1.2: Dependency Injection System

```
Create a comprehensive dependency injection system for iOS app using protocol-oriented programming.

Requirements:
- Protocol-based service definitions
- Container class for service registration and resolution
- Support for singleton and transient lifetimes
- Environment integration for SwiftUI views

Create:
1. DIContainer.swift - Main dependency container
2. ServiceProtocols.swift - All service protocol definitions
3. Environment+DI.swift - SwiftUI environment integration

Services needed:
- MarketDataServiceProtocol
- PortfolioServiceProtocol  
- TransactionServiceProtocol
- AnalyticsServiceProtocol

Include mock implementations for testing and proper error handling.
```

**Expected Output**: Complete DI system with protocols and container

### Prompt 1.3: SwiftData Model Definitions

```
Create comprehensive SwiftData models for a stock portfolio tracking app.

Models needed:
1. PortfolioAsset - Individual holdings
2. Transaction - Buy/sell/dividend records  
3. PortfolioSnapshot - Historical performance tracking
4. PriceSnapshot - Market price history
5. UserTag - Custom categorization

Requirements:
- Proper @Model decorators and relationships
- Computed properties for calculations
- Validation logic and business rules
- Migration support for schema updates
- Sample data generation for testing

Include:
- Cascade delete rules
- Indexed properties for performance
- Enum types for asset types and markets
- UUID primary keys
- Date tracking for all entities

Generate production-ready SwiftData models with comprehensive documentation.
```

**Expected Output**: Complete SwiftData model definitions with relationships

## Phase 2: Transaction Logic & Business Rules

### Prompt 2.1: Transaction Entry ViewModel

```
Create a comprehensive TransactionEntryViewModel for iOS stock portfolio app.

Requirements:
- SwiftUI ObservableObject with @Published properties
- Real-time form validation with specific error messages
- Support for buy/sell/dividend transaction types
- Price and quantity validation
- Fee calculation and currency conversion
- Ticker symbol validation and search integration

Features needed:
- Form state management (idle/loading/success/error)
- Input sanitization and formatting
- Duplicate transaction detection
- Cost basis calculations
- Auto-complete for ticker symbols
- Date picker with reasonable defaults

Create production-ready ViewModel with:
- Proper error handling and user feedback
- Async/await for API calls
- Combine publishers for reactive updates
- Unit test considerations
- Accessibility support

Generate clean, maintainable code following iOS best practices.
```

**Expected Output**: Complete TransactionEntryViewModel with validation logic

### Prompt 2.2: Portfolio Calculator Service

```
Create a PortfolioCalculator service for advanced financial metrics calculation.

Required calculations:
- Total portfolio value and daily change
- Realized vs unrealized gains/losses  
- Time-weighted return (TWR) with cash flow adjustments
- Money-weighted return (Internal Rate of Return)
- Average cost basis with FIFO/LIFO support
- Portfolio allocation by asset type and custom tags
- Dividend yield and income tracking
- Risk metrics (volatility, beta, Sharpe ratio)

Requirements:
- Protocol-based design for testability
- Async calculations for large portfolios
- Currency conversion support (USD/TWD)
- Historical performance tracking
- Thread-safe implementation
- Comprehensive error handling

Create:
1. PortfolioCalculatorProtocol
2. PortfolioCalculator implementation
3. CalculationResult types
4. Performance benchmarking
5. Unit tests for accuracy validation

Generate financial-grade calculation engine with proper documentation.
```

**Expected Output**: Complete portfolio calculation service with financial metrics

### Prompt 2.3: Transaction Repository

```
Create a comprehensive TransactionRepository for SwiftData operations.

Features required:
- Full CRUD operations (Create, Read, Update, Delete)
- Transaction history with filtering and sorting
- Bulk operations for CSV import/export
- Transaction search and pagination
- Audit trail for all changes
- Optimistic concurrency handling

Repository methods:
- addTransaction(_:) with validation
- updateTransaction(_:) with recalculation triggers
- deleteTransaction(id:) with cascade effects
- getTransactions(for asset:, dateRange:)
- searchTransactions(query:, filters:)
- importTransactions(from csvData:)
- exportTransactions(dateRange:) -> CSV

Requirements:
- Protocol-based design
- Async/await throughout
- Comprehensive error handling
- Performance optimization for large datasets
- SwiftData best practices
- Unit testing support

Generate production-ready repository with proper error handling.
```

**Expected Output**: Complete transaction repository with CRUD operations

## Phase 3: Dashboard Implementation & User Interface

### Prompt 3.1: Main Dashboard View

```
Create a polished DashboardView for iOS stock portfolio app using SwiftUI.

UI Components required:
- Portfolio value header with large, animated numbers
- Daily change indicator with color coding
- Performance summary cards (Total Return, Realized/Unrealized Gains)
- Asset holdings list with performance indicators
- Pull-to-refresh functionality
- Floating action button for quick transaction entry
- Search and filter capabilities

Animation requirements:
- numericText() transitions for value changes
- Staggered list item animations with spring effects
- Loading states with skeleton views
- Smooth color transitions for gain/loss indicators
- Haptic feedback for user interactions

Features needed:
- Dark mode support with semantic colors
- Accessibility with VoiceOver labels
- Responsive design for different screen sizes
- Empty state handling for new users
- Error state display with retry options

Create production-ready SwiftUI view with:
- Proper state management
- Performance optimizations
- Clean architecture separation
- Comprehensive documentation

Generate elegant, fluid iOS interface following Apple's HIG.
```

**Expected Output**: Complete dashboard UI with animations and responsive design

### Prompt 3.2: Asset Row Component

```
Create a sophisticated AssetRowView component for the portfolio holdings list.

Display requirements:
- Asset ticker symbol and company name
- Current price with currency formatting
- Quantity held and total value
- Unrealized gain/loss with percentage
- Daily price change indicator
- Allocation percentage of total portfolio

Visual design:
- Clean, professional layout with proper spacing
- Color coding for positive/negative performance
- Typography hierarchy for information density
- Asset logo/icon support (placeholder for now)
- Progress indicator for allocation percentage

Interactive features:
- Tap gesture for navigation to detail view
- Contextual swipe actions (Edit, Delete, View Details)
- Long press for quick actions menu
- Haptic feedback for all interactions

Requirements:
- SwiftUI ViewBuilder pattern
- Accessibility support
- Dark mode compatibility
- Animation support for value changes
- Reusable and configurable design

Create production-ready component with proper documentation and preview data.
```

**Expected Output**: Reusable AssetRowView component with interactive features

### Prompt 3.3: Dashboard ViewModel

```
Create a comprehensive DashboardViewModel for portfolio dashboard functionality.

State management:
- Portfolio summary data (total value, daily change, returns)
- Holdings list with real-time updates
- Loading states for different data sections
- Error handling and retry mechanisms
- Pull-to-refresh coordination
- Search and filter state

Data aggregation:
- Real-time portfolio value calculation
- Performance metrics computation
- Asset allocation analysis
- Currency conversion handling
- Historical comparison data

Features required:
- ObservableObject with @Published properties
- Async data loading with proper cancellation
- Background refresh capabilities
- Combine integration for reactive updates
- Memory management for large portfolios
- Offline mode with cached data

Service integration:
- Portfolio calculation service
- Market data service
- Transaction repository
- User preferences service

Create production-ready ViewModel with:
- Comprehensive error handling
- Unit testing considerations
- Performance optimizations
- Clean separation of concerns

Generate maintainable, testable code following MVVM best practices.
```

**Expected Output**: Complete dashboard ViewModel with reactive state management

## Phase 4: Market Data APIs & Real-Time Updates

### Prompt 4.1: Market Data Service

```
Create a robust MarketDataService for stock price fetching and real-time updates.

API integrations needed:
- Alpha Vantage for US market data
- Taiwan Stock Exchange API for local market
- Exchange rate service for currency conversion
- Fallback providers for redundancy

Service features:
- Current price fetching with caching
- Historical price data retrieval
- Symbol search with autocompletion
- Real-time quote updates during market hours
- Batch price requests for efficiency
- Rate limiting and quota management

Requirements:
- Protocol-based design for testability
- Async/await with proper error handling
- Response caching with expiration
- Network monitoring and offline handling
- Background refresh capabilities
- API key management and security

Create:
1. MarketDataServiceProtocol
2. AlphaVantageMarketDataService
3. TWMarketDataService
4. MockMarketDataService for testing
5. APIResponse models and error types

Generate production-ready service with comprehensive error handling and documentation.
```

**Expected Output**: Complete market data service with multiple provider support

### Prompt 4.2: Background Price Update Service

```
Create a sophisticated PriceUpdateService for background market data synchronization.

Background update features:
- Scheduled price updates during market hours
- Intelligent update frequency based on volatility
- Background app refresh support
- Silent push notification handling
- Batch updates for portfolio holdings

Caching strategy:
- Multi-tier caching (memory, disk, network)
- Cache invalidation policies
- Offline-first approach with sync when online
- Data compression for historical prices
- Cache warming for frequently accessed data

Smart scheduling:
- Market hours detection for different exchanges
- Reduced frequency after market close
- Weekend and holiday handling
- User preference for update intervals
- Battery optimization considerations

Requirements:
- Core Data/SwiftData integration
- Background Tasks framework usage
- Network reachability monitoring
- Thread-safe operations
- Memory efficient for large datasets

Create production-ready service with:
- Robust error recovery
- Performance monitoring
- User notification for critical updates
- Comprehensive logging

Generate efficient, battery-conscious background service.
```

**Expected Output**: Complete background price update system with intelligent scheduling

### Prompt 4.3: Symbol Search Service

```
Create an intelligent SymbolSearchService for stock ticker discovery and validation.

Search capabilities:
- Real-time symbol search with autocomplete
- Company name and ticker matching
- Support for US and Taiwan markets
- Popular symbols suggestion
- Recent search history
- Search result ranking and relevance

Data sources:
- Alpha Vantage symbol search API
- Taiwan stock exchange symbol database  
- Local cache for offline search
- User's existing portfolio symbols
- Trending/popular symbols feed

Features required:
- Debounced search to avoid API spam
- Fuzzy matching for typos and partial matches
- Multi-language support (English/Traditional Chinese)
- Result categorization (stocks, ETFs, indexes)
- Search analytics for improvement

UI integration:
- SwiftUI SearchableSymbolPicker component
- Async search with loading indicators
- Search result caching
- Accessibility support
- Keyboard shortcuts and navigation

Create:
1. SymbolSearchServiceProtocol
2. Implementation with multiple data sources
3. SearchResult model with metadata
4. SearchableSymbolPicker SwiftUI component
5. Search caching and persistence

Generate responsive search experience with excellent UX.
```

**Expected Output**: Complete symbol search service with autocomplete UI component

## Phase 5: Advanced Analytics & Chart Visualizations

### Prompt 5.1: Portfolio Charts with Swift Charts

```
Create comprehensive portfolio visualization components using Swift Charts framework.

Chart types required:
1. Portfolio Value Over Time - Line/Area chart with time series data
2. Asset Allocation - Donut chart with interactive segments
3. Performance Attribution - Stacked bar chart showing contribution
4. Gains/Losses Timeline - Combined chart with realized/unrealized gains
5. Dividend Income - Bar chart with trend line
6. Volatility Analysis - Risk/return scatter plot

Interactive features:
- Chart scrubbing with crosshair and data point display
- Time range selection (1M, 6M, 1Y, YTD, All)
- Zoom and pan capabilities
- Tap-to-highlight chart segments
- Export chart as image functionality
- Accessibility support with chart descriptions

Chart customization:
- Dynamic color schemes based on performance
- Responsive design for different screen sizes
- Dark mode support with semantic colors
- Smooth animations for data updates
- Loading states and error handling

Requirements:
- SwiftUI integration with Swift Charts
- Efficient data processing for large datasets
- Memory optimization for historical data
- Real-time updates with animated transitions
- Unit tests for chart calculations

Create production-ready chart components with excellent performance.
```

**Expected Output**: Complete set of interactive portfolio charts with Swift Charts

### Prompt 5.2: Analytics ViewModel

```
Create a sophisticated AnalyticsViewModel for portfolio performance analysis and chart data preparation.

Analytics calculations:
- Time-Weighted Return (TWR) with GIPS compliance
- Money-Weighted Return (Internal Rate of Return)
- Risk-adjusted returns (Sharpe, Treynor ratios)
- Maximum drawdown and recovery periods
- Alpha and beta calculations vs benchmarks
- Portfolio volatility and correlation analysis
- Sector and geographic allocation analysis

Chart data preparation:
- Time series data aggregation and smoothing
- Performance attribution calculations
- Benchmark comparison data processing
- Risk metrics calculation and visualization
- Dividend tracking and forecasting
- Currency impact analysis for multi-currency portfolios

Performance optimizations:
- Incremental calculation updates
- Background processing for complex analytics
- Data caching for expensive calculations
- Memory efficient data structures
- Async computation with progress indicators

Requirements:
- ObservableObject with reactive data updates
- Statistical accuracy with proper financial formulas
- Multi-threading for complex calculations
- Comprehensive error handling
- Unit testing with known datasets

Create production-grade analytics engine with institutional-quality calculations.
```

**Expected Output**: Complete analytics ViewModel with professional-grade financial calculations

### Prompt 5.3: Analytics Dashboard View

```
Create a comprehensive AnalyticsView showcasing portfolio performance with interactive charts and metrics.

UI structure:
- Tab-based navigation for different analytics categories
- Performance Overview tab with key metrics cards
- Charts tab with interactive visualizations
- Risk Analysis tab with volatility and correlation data
- Benchmark Comparison tab with market index overlays

Key metrics display:
- Total Return, IRR, and TWR with time period selection
- Risk metrics (Volatility, Sharpe ratio, Max drawdown)
- Allocation breakdown with visual percentages
- Top performers and underperformers
- Dividend yield and income projections

Interactive features:
- Chart time range picker with smooth transitions
- Metric cards with drill-down capabilities
- Export functionality for reports and charts
- Filter options by asset type, tag, or time period
- Search within analytics data

Visual design:
- Clean, professional layout following Apple HIG
- Color-coded performance indicators
- Typography hierarchy for data readability
- Responsive grid layout for different screen sizes
- Loading states and empty state handling

Requirements:
- SwiftUI with advanced layout techniques
- Integration with Swift Charts components
- Accessibility support throughout
- Dark mode compatibility
- Performance optimization for smooth scrolling

Generate institutional-quality analytics interface.
```

**Expected Output**: Complete analytics dashboard with professional visualization and metrics

## Copilot Optimization Strategies

### General Principles

1. **Context Setting**: Always start with clear role definition and project context
2. **Incremental Development**: Break complex features into smaller, testable components
3. **Code Quality**: Request production-ready code with documentation and error handling
4. **Testing Focus**: Include unit testing considerations in every prompt
5. **iOS Specifics**: Emphasize iOS best practices, performance, and Apple guidelines

### Prompt Structure Template

```
Act as an expert iOS developer with [X] years of Swift/SwiftUI experience.

Context: [Specific project context and architectural requirements]

Requirements:
1. [Clear, numbered requirement with success criteria]
2. [Performance or constraint specification]
3. [iOS version and framework requirements]

Create:
- [Specific files or components needed]
- [Expected functionality and features]

Include:
- Production-ready code with documentation
- Error handling and edge cases
- Unit testing considerations
- iOS best practices compliance

Generate [specific output expectation].
```

### Iterative Refinement Approach

1. **Initial Prompt**: Start with basic implementation request
2. **Follow-up 1**: Add error handling and edge cases
3. **Follow-up 2**: Enhance with animations and UX polish
4. **Follow-up 3**: Optimize for performance and testing
5. **Final Review**: Request comprehensive code review and improvements

### Context Enhancement Techniques

- Reference existing files and their relationships
- Specify MVVM, dependency injection, and protocol usage
- Mention specific frameworks (SwiftUI, SwiftData, Combine)
- Include memory, battery, and responsiveness constraints

## Usage Instructions

1. **Sequential Development**: Follow the prompts in order for best results
2. **Context Preservation**: Keep previous code context when moving between prompts
3. **Testing Integration**: Test each component before proceeding to the next
4. **Refinement**: Use follow-up prompts to enhance and polish implementations
5. **Documentation**: Maintain comprehensive documentation throughout development

This prompt collection ensures systematic, high-quality iOS development with AI assistance while maintaining professional standards and best practices.