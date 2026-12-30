import Foundation

// MARK: - Mock Market Data Service

/// Mock implementation of MarketDataServiceProtocol for development and testing
class MockMarketDataService: MarketDataServiceProtocol {
    
    /// Mock ticker database for search functionality
    private let mockTickerDatabase: [SymbolSearchResult] = [
        SymbolSearchResult(symbol: "AAPL", name: "Apple Inc.", market: .us, type: .stock, currency: "USD"),
        SymbolSearchResult(symbol: "MSFT", name: "Microsoft Corporation", market: .us, type: .stock, currency: "USD"),
        SymbolSearchResult(symbol: "GOOGL", name: "Alphabet Inc.", market: .us, type: .stock, currency: "USD"),
        SymbolSearchResult(symbol: "TSLA", name: "Tesla, Inc.", market: .us, type: .stock, currency: "USD"),
        SymbolSearchResult(symbol: "NVDA", name: "NVIDIA Corporation", market: .us, type: .stock, currency: "USD"),
        SymbolSearchResult(symbol: "2330.TW", name: "Taiwan Semiconductor", market: .tw, type: .stock, currency: "TWD"),
        SymbolSearchResult(symbol: "2317.TW", name: "Hon Hai Precision", market: .tw, type: .stock, currency: "TWD"),
        SymbolSearchResult(symbol: "SPY", name: "SPDR S&P 500 ETF", market: .us, type: .etf, currency: "USD"),
        SymbolSearchResult(symbol: "VTI", name: "Vanguard Total Stock Market ETF", market: .us, type: .etf, currency: "USD")
    ]
    
    func fetchCurrentPrice(for symbol: String) async throws -> Double {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 500_000_000) // 0.5 seconds
        
        // Return mock prices based on ticker
        switch symbol {
        case "AAPL": return 175.50
        case "MSFT": return 380.25
        case "GOOGL": return 142.80
        case "TSLA": return 248.75
        case "NVDA": return 875.30
        case "2330.TW": return 520.00
        case "2317.TW": return 105.50
        case "SPY": return 445.20
        case "VTI": return 240.85
        default: return Double.random(in: 50...500)
        }
    }
    
    func fetchHistoricalPrices(for symbol: String, period: TimePeriod) async throws -> [PriceSnapshot] {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 1_000_000_000) // 1 second
        
        let currentPrice = try await fetchCurrentPrice(for: symbol)
        let days = daysForPeriod(period)
        var prices: [PriceSnapshot] = []
        
        for i in 0..<days {
            let date = Calendar.current.date(byAdding: .day, value: -i, to: Date()) ?? Date()
            let variation = Double.random(in: 0.95...1.05)
            let price = currentPrice * variation
            
            let snapshot = PriceSnapshot(
                tickerSymbol: symbol,
                date: date,
                closePrice: price,
                currency: symbol.contains(".TW") ? "TWD" : "USD",
                source: "MockService"
            )
            prices.append(snapshot)
        }
        
        return prices.sorted { $0.date < $1.date }
    }
    
    func searchSymbols(query: String) async throws -> [SymbolSearchResult] {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 300_000_000) // 0.3 seconds
        
        guard !query.isEmpty else { return [] }
        
        return mockTickerDatabase.filter { result in
            result.symbol.localizedCaseInsensitiveContains(query) ||
            result.name.localizedCaseInsensitiveContains(query)
        }
    }
    
    func fetchExchangeRate(from: Currency, to: Currency) async throws -> Double {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 300_000_000) // 0.3 seconds
        
        // Mock exchange rates
        switch (from, to) {
        case (.usd, .twd): return 31.5
        case (.twd, .usd): return 1.0 / 31.5
        case (.usd, .eur): return 0.85
        case (.eur, .usd): return 1.0 / 0.85
        case (.usd, .jpy): return 150.0
        case (.jpy, .usd): return 1.0 / 150.0
        default: return 1.0
        }
    }
    
    private func daysForPeriod(_ period: TimePeriod) -> Int {
        switch period {
        case .oneMonth: return 30
        case .sixMonths: return 180
        case .oneYear: return 365
        case .yearToDate: return Calendar.current.ordinality(of: .day, in: .year, for: Date()) ?? 365
        case .all: return 1825 // 5 years
        }
    }
}

// MARK: - Mock Portfolio Service

/// Mock implementation of PortfolioServiceProtocol for development and testing
class MockPortfolioService: PortfolioServiceProtocol {
    
    func calculateTotalValue() -> Double {
        return 50000.0 // Mock total value
    }
    
    func calculateUnrealizedGains() -> Double {
        return 5000.0 // Mock unrealized gains
    }
    
    func calculateRealizedGains() -> Double {
        return 1500.0 // Mock realized gains
    }
    
    func calculateTimeWeightedReturn(period: TimePeriod) -> Double {
        // Mock TWR based on period
        switch period {
        case .oneMonth: return 0.025 // 2.5%
        case .sixMonths: return 0.08 // 8%
        case .oneYear: return 0.12 // 12%
        case .yearToDate: return 0.095 // 9.5%
        case .all: return 0.15 // 15%
        }
    }
    
    func calculateMoneyWeightedReturn(period: TimePeriod) -> Double {
        // Mock MWR, typically slightly different from TWR
        return calculateTimeWeightedReturn(period: period) - 0.005
    }
    
    func generatePortfolioSnapshot(date: Date) -> PortfolioSnapshot {
        return PortfolioSnapshot(
            date: date,
            totalValue: calculateTotalValue(),
            baseCurrency: "USD",
            realizedGains: calculateRealizedGains(),
            unrealizedGains: calculateUnrealizedGains(),
            cashPosition: 2500.0,
            dividendIncome: 800.0
        )
    }
}

// MARK: - Transaction Repository

/// Implementation of transaction repository services
class TransactionRepository: TransactionServiceProtocol {
    
    func addTransaction(_ transaction: Transaction) async throws {
        // Mock implementation - would normally save to SwiftData
        try validateTransaction(transaction)
        print("Transaction added: \(transaction.transactionType.displayName) \(transaction.quantity) shares")
    }
    
    func updateTransaction(_ transaction: Transaction) async throws {
        // Mock implementation
        try validateTransaction(transaction)
        print("Transaction updated: \(transaction.id)")
    }
    
    func deleteTransaction(id: UUID) async throws {
        // Mock implementation
        print("Transaction deleted: \(id)")
    }
    
    func getTransactions(for asset: PortfolioAsset) -> [Transaction] {
        // Mock implementation - would normally fetch from SwiftData
        return asset.transactions
    }
    
    func validateTransaction(_ transaction: Transaction) throws {
        // Basic validation rules
        guard transaction.quantity > 0 else {
            throw TransactionError.invalidQuantity
        }
        
        guard transaction.pricePerShare > 0 else {
            throw TransactionError.invalidPrice
        }
        
        guard transaction.date <= Date() else {
            throw TransactionError.futureDate
        }
    }
}

// MARK: - Mock Transaction Service

/// Mock implementation of TransactionServiceProtocol for development and testing
class MockTransactionService: TransactionServiceProtocol {
    
    func addTransaction(_ transaction: Transaction) async throws {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 200_000_000) // 0.2 seconds
        // Mock implementation - would normally save to database
    }
    
    func updateTransaction(_ transaction: Transaction) async throws {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 200_000_000) // 0.2 seconds
        // Mock implementation - would normally update in database
    }
    
    func deleteTransaction(id: UUID) async throws {
        // Simulate network delay
        try await Task.sleep(nanoseconds: 200_000_000) // 0.2 seconds
        // Mock implementation - would normally delete from database
    }
    
    func getTransactions(for asset: PortfolioAsset) -> [Transaction] {
        // Return asset's transactions
        return asset.transactions
    }
    
    func validateTransaction(_ transaction: Transaction) throws {
        // Mock validation rules
        guard transaction.quantity > 0 else {
            throw TransactionValidationError.invalidQuantity
        }
        
        guard transaction.pricePerShare > 0 else {
            throw TransactionValidationError.invalidPrice
        }
        
        guard let asset = transaction.asset, !asset.tickerSymbol.isEmpty else {
            throw TransactionValidationError.missingAsset
        }
    }
}

// MARK: - Mock Analytics Service

/// Mock implementation of AnalyticsServiceProtocol for development and testing
class MockAnalyticsService: AnalyticsServiceProtocol {
    
    func calculateVolatility(period: TimePeriod) -> Double {
        // Mock volatility based on period
        switch period {
        case .oneMonth: return 0.15 // 15%
        case .sixMonths: return 0.18 // 18%
        case .oneYear: return 0.22 // 22%
        case .yearToDate: return 0.20 // 20%
        case .all: return 0.25 // 25%
        }
    }
    
    func calculateSharpeRatio(period: TimePeriod) -> Double {
        // Mock Sharpe ratio calculation
        let returns = MockPortfolioService().calculateTimeWeightedReturn(period: period)
        let volatility = calculateVolatility(period: period)
        let riskFreeRate = 0.02 // 2% risk-free rate
        
        return (returns - riskFreeRate) / volatility
    }
    
    func calculateMaxDrawdown(period: TimePeriod) -> Double {
        // Mock max drawdown
        switch period {
        case .oneMonth: return -0.05 // -5%
        case .sixMonths: return -0.08 // -8%
        case .oneYear: return -0.12 // -12%
        case .yearToDate: return -0.10 // -10%
        case .all: return -0.18 // -18%
        }
    }
    
    func calculateBeta(period: TimePeriod) -> Double {
        // Mock beta calculation (correlation with market)
        return 1.15 // Slightly more volatile than market
    }
    
    func calculateAlpha(period: TimePeriod) -> Double {
        // Mock alpha calculation (excess return over market)
        return 0.02 // 2% alpha
    }
    
    func generatePerformanceAttribution() -> [AssetPerformance] {
        // Mock performance attribution data
        // In a real implementation, this would calculate each asset's contribution to portfolio performance
        return []
    }
    
    func calculateAssetAllocation() -> [AllocationData] {
        // Mock asset allocation data
        return [
            AllocationData(category: "Technology", value: 25000, percentage: 50.0, color: "#007AFF"),
            AllocationData(category: "Healthcare", value: 12500, percentage: 25.0, color: "#34C759"),
            AllocationData(category: "Finance", value: 7500, percentage: 15.0, color: "#FF9500"),
            AllocationData(category: "Consumer", value: 5000, percentage: 10.0, color: "#FF3B30")
        ]
    }
}

// MARK: - Error Types

enum TransactionError: LocalizedError {
    case invalidQuantity
    case invalidPrice
    case futureDate
    
    var errorDescription: String? {
        switch self {
        case .invalidQuantity:
            return "Quantity must be greater than zero"
        case .invalidPrice:
            return "Price must be greater than zero"
        case .futureDate:
            return "Transaction date cannot be in the future"
        }
    }
}

enum TransactionValidationError: LocalizedError {
    case invalidQuantity
    case invalidPrice
    case missingAsset
    
    var errorDescription: String? {
        switch self {
        case .invalidQuantity:
            return "Quantity must be greater than zero"
        case .invalidPrice:
            return "Price must be greater than zero"
        case .missingAsset:
            return "Transaction must be associated with an asset"
        }
    }
}
