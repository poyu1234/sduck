import Foundation

// MARK: - Supporting Types

/// Time period for historical data queries
enum TimePeriod: String, CaseIterable {
    case oneMonth = "1M"
    case sixMonths = "6M"
    case oneYear = "1Y"
    case yearToDate = "YTD"
    case all = "ALL"
}

/// Symbol search result for ticker autocomplete
struct SymbolSearchResult: Identifiable {
    let id = UUID()
    let symbol: String
    let name: String
    let market: Market
    let type: AssetType
    let currency: String
}

// MARK: - Market Data Service Protocol

/// Protocol for fetching market data from various providers
protocol MarketDataServiceProtocol {
    /// Fetch current price for a given symbol
    func fetchCurrentPrice(for symbol: String) async throws -> Double
    
    /// Fetch historical prices for a symbol over a time period
    func fetchHistoricalPrices(for symbol: String, period: TimePeriod) async throws -> [PriceSnapshot]
    
    /// Search for symbols matching a query
    func searchSymbols(query: String) async throws -> [SymbolSearchResult]
    
    /// Fetch exchange rate between two currencies
    func fetchExchangeRate(from: Currency, to: Currency) async throws -> Double
}

// MARK: - Portfolio Service Protocol

/// Protocol for portfolio calculations and metrics
protocol PortfolioServiceProtocol {
    /// Calculate total portfolio value
    func calculateTotalValue() -> Double
    
    /// Calculate unrealized gains/losses
    func calculateUnrealizedGains() -> Double
    
    /// Calculate realized gains/losses
    func calculateRealizedGains() -> Double
    
    /// Calculate time-weighted return for a period
    func calculateTimeWeightedReturn(period: TimePeriod) -> Double
    
    /// Calculate money-weighted return (IRR) for a period
    func calculateMoneyWeightedReturn(period: TimePeriod) -> Double
    
    /// Generate portfolio snapshot for a specific date
    func generatePortfolioSnapshot(date: Date) -> PortfolioSnapshot
}

// MARK: - Transaction Service Protocol

/// Protocol for transaction management operations
protocol TransactionServiceProtocol {
    /// Add a new transaction
    func addTransaction(_ transaction: Transaction) async throws
    
    /// Update an existing transaction
    func updateTransaction(_ transaction: Transaction) async throws
    
    /// Delete a transaction by ID
    func deleteTransaction(id: UUID) async throws
    
    /// Get all transactions for a specific asset
    func getTransactions(for asset: PortfolioAsset) -> [Transaction]
    
    /// Validate a transaction before saving
    func validateTransaction(_ transaction: Transaction) throws
}

// MARK: - Analytics Service Protocol

/// Protocol for advanced analytics and reporting
protocol AnalyticsServiceProtocol {
    /// Calculate portfolio volatility
    func calculateVolatility(period: TimePeriod) -> Double
    
    /// Calculate Sharpe ratio
    func calculateSharpeRatio(period: TimePeriod) -> Double
    
    /// Calculate maximum drawdown
    func calculateMaxDrawdown(period: TimePeriod) -> Double
    
    /// Calculate beta (correlation with market)
    func calculateBeta(period: TimePeriod) -> Double
    
    /// Calculate alpha (excess return over market)
    func calculateAlpha(period: TimePeriod) -> Double
    
    /// Generate performance attribution data
    func generatePerformanceAttribution() -> [AssetPerformance]
    
    /// Calculate asset allocation breakdown
    func calculateAssetAllocation() -> [AllocationData]
}

// MARK: - Supporting Analytics Types

struct AssetPerformance: Identifiable {
    let id = UUID()
    let asset: PortfolioAsset
    let contribution: Double
    let weight: Double
    let returnValue: Double // Fixed: changed 'return' to 'returnValue' to avoid reserved keyword
}

struct AllocationData: Identifiable {
    let id = UUID()
    let category: String
    let value: Double
    let percentage: Double
    let color: String
}
