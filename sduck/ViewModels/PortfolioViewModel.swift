import Foundation
import SwiftData

// MARK: - Enums

/// Types of assets that can be held in the portfolio
enum AssetType: String, CaseIterable, Codable {
    case stock = "stock"
    case etf = "etf"
    case reit = "reit"
    case commodity = "commodity"
    case crypto = "crypto"
    
    var displayName: String {
        switch self {
        case .stock: return "Stock"
        case .etf: return "ETF"
        case .reit: return "REIT"
        case .commodity: return "Commodity"
        case .crypto: return "Cryptocurrency"
        }
    }
}

/// Market exchanges where assets can be traded
enum Market: String, CaseIterable, Codable {
    case us = "US"
    case tw = "TW"
    case other = "OTHER"
    
    var displayName: String {
        switch self {
        case .us: return "United States"
        case .tw: return "Taiwan"
        case .other: return "Other"
        }
    }
}

/// Types of transactions that can be recorded
enum TransactionType: String, CaseIterable, Codable {
    case buy = "buy"
    case sell = "sell"
    case dividend = "dividend"
    case split = "split"
    case fee = "fee"
    case transfer = "transfer"
    
    var displayName: String {
        switch self {
        case .buy: return "Buy"
        case .sell: return "Sell"
        case .dividend: return "Dividend"
        case .split: return "Stock Split"
        case .fee: return "Fee"
        case .transfer: return "Transfer"
        }
    }
}

// MARK: - SwiftData Models

/// Represents a single asset held by the user
@Model
final class PortfolioAsset {
    var id: UUID = UUID()
    var tickerSymbol: String
    var assetName: String
    var assetType: AssetType
    var market: Market
    var currency: String
    var customTags: [String] = []
    var isActive: Bool = true
    var dateAdded: Date = Date()
    var lastUpdated: Date = Date()
    
    // Relationships
    @Relationship(deleteRule: .cascade) var transactions: [Transaction] = []
    @Relationship(deleteRule: .cascade) var priceHistory: [PriceSnapshot] = []
    
    init(tickerSymbol: String, assetName: String, assetType: AssetType, market: Market, currency: String) {
        self.tickerSymbol = tickerSymbol
        self.assetName = assetName
        self.assetType = assetType
        self.market = market
        self.currency = currency
    }
    
    // MARK: - Computed Properties
    
    /// Calculate total quantity from all transactions
    var totalQuantity: Double {
        transactions.reduce(0) { total, transaction in
            switch transaction.transactionType {
            case .buy:
                return total + transaction.quantity
            case .sell:
                return total - transaction.quantity
            case .split:
                // Handle stock splits - multiply existing quantity
                return total * transaction.quantity
            default:
                return total
            }
        }
    }
    
    /// Weighted average cost basis
    var averageCost: Double {
        let buyTransactions = transactions.filter { $0.transactionType == .buy }
        let totalQuantity = buyTransactions.reduce(0) { $0 + $1.quantity }
        let totalCost = buyTransactions.reduce(0) { $0 + $1.totalCost }
        
        guard totalQuantity > 0 else { return 0 }
        return totalCost / totalQuantity
    }
    
    /// Current market value of the asset
    var currentValue: Double {
        guard let latestPrice = priceHistory.sorted(by: { $0.date > $1.date }).first else {
            return 0
        }
        return totalQuantity * latestPrice.closePrice
    }
    
    /// Unrealized gain or loss
    var unrealizedGainLoss: Double {
        guard totalQuantity > 0 else { return 0 }
        return currentValue - (totalQuantity * averageCost)
    }
    
    /// Total dividends received from this asset
    var totalDividends: Double {
        transactions.filter { $0.transactionType == .dividend }.reduce(0) { $0 + $1.totalCost }
    }
}

/// Represents a single transaction record
@Model
final class Transaction: @unchecked Sendable {
    @Attribute(.unique) var id: UUID = UUID()
    var date: Date
    var transactionType: TransactionType
    var quantity: Double
    var pricePerShare: Double
    var fees: Double?
    @Attribute(.externalStorage) var notes: String?
    var exchangeRate: Double?
    
    // Relationship
    var asset: PortfolioAsset?
    
    init(date: Date, transactionType: TransactionType, quantity: Double, pricePerShare: Double, fees: Double? = nil, notes: String? = nil, exchangeRate: Double? = nil) {
        self.date = date
        self.transactionType = transactionType
        self.quantity = quantity
        self.pricePerShare = pricePerShare
        self.fees = fees
        self.notes = notes
        self.exchangeRate = exchangeRate
    }
    
    /// Computed property for the total cost of the transaction
    var totalCost: Double {
        (quantity * pricePerShare) + (fees ?? 0)
    }
}

/// Daily record of portfolio's total value for historical charting
@Model
final class PortfolioSnapshot {
    @Attribute(.unique) var id: UUID = UUID()
    var date: Date
    var totalValue: Double
    var baseCurrency: String
    var realizedGains: Double
    var unrealizedGains: Double
    var cashPosition: Double
    var dividendIncome: Double
    
    init(date: Date, totalValue: Double, baseCurrency: String, realizedGains: Double, unrealizedGains: Double, cashPosition: Double, dividendIncome: Double) {
        self.date = date
        self.totalValue = totalValue
        self.baseCurrency = baseCurrency
        self.realizedGains = realizedGains
        self.unrealizedGains = unrealizedGains
        self.cashPosition = cashPosition
        self.dividendIncome = dividendIncome
    }
    
    /// Computed property for the total return of the portfolio
    var totalReturn: Double {
        realizedGains + unrealizedGains + dividendIncome
    }
}

/// Historical price data for assets
@Model
final class PriceSnapshot: @unchecked Sendable {
    @Attribute(.unique) var id: UUID = UUID()
    var tickerSymbol: String
    var date: Date
    var openPrice: Double?
    var highPrice: Double?
    var lowPrice: Double?
    var closePrice: Double
    var volume: Int64?
    var adjustedClose: Double?
    var currency: String
    var source: String
    
    // Relationship
    var asset: PortfolioAsset?
    
    init(tickerSymbol: String, date: Date, closePrice: Double, currency: String, source: String, openPrice: Double? = nil, highPrice: Double? = nil, lowPrice: Double? = nil, volume: Int64? = nil, adjustedClose: Double? = nil) {
        self.tickerSymbol = tickerSymbol
        self.date = date
        self.closePrice = closePrice
        self.currency = currency
        self.source = source
        self.openPrice = openPrice
        self.highPrice = highPrice
        self.lowPrice = lowPrice
        self.volume = volume
        self.adjustedClose = adjustedClose
    }
}

/// Custom user-defined categories
@Model
final class UserTag {
    @Attribute(.unique) var id: UUID = UUID()
    var name: String
    var color: String // Hex color code
    var icon: String? // SF Symbol name
    var createdDate: Date = Date()
    var isActive: Bool = true
    
    init(name: String, color: String, icon: String? = nil) {
        self.name = name
        self.color = color
        self.icon = icon
    }
}

/// User preferences and app configuration
@Model
final class AppSettings {
    @Attribute(.unique) var id: UUID = UUID()
    var baseCurrency: String
    var refreshInterval: Int // Minutes
    var enableNotifications: Bool
    var enableHaptics: Bool
    var colorScheme: String
    var enableiCloudSync: Bool
    var lastSyncDate: Date?
    
    init(baseCurrency: String, refreshInterval: Int, enableNotifications: Bool, enableHaptics: Bool, colorScheme: String, enableiCloudSync: Bool) {
        self.baseCurrency = baseCurrency
        self.refreshInterval = refreshInterval
        self.enableNotifications = enableNotifications
        self.enableHaptics = enableHaptics
        self.colorScheme = colorScheme
        self.enableiCloudSync = enableiCloudSync
    }
}

enum Currency: String, CaseIterable, Codable {
    case usd = "USD"
    case twd = "TWD"
    case eur = "EUR"
    case jpy = "JPY"
    
    var displayName: String {
        switch self {
        case .usd: return "US Dollar"
        case .twd: return "New Taiwan Dollar"
        case .eur: return "Euro"
        case .jpy: return "Japanese Yen"
        }
    }
}

/// News article for the news feed
@Model
final class NewsArticle {
    @Attribute(.unique) var id: UUID = UUID()
    var title: String
    var content: String
    var publishedDate: Date
    var source: String
    var url: String?
    var imageURL: String?
    
    init(title: String, content: String, publishedDate: Date, source: String, url: String? = nil, imageURL: String? = nil) {
        self.title = title
        self.content = content
        self.publishedDate = publishedDate
        self.source = source
        self.url = url
        self.imageURL = imageURL
    }
}

/// Portfolio container (legacy model for compatibility)
@Model
final class Portfolio {
    @Attribute(.unique) var id: UUID = UUID()
    var name: String
    var createdDate: Date = Date()
    
    init(name: String) {
        self.name = name
    }
}

/// Stock model (legacy model for compatibility)
@Model
final class Stock {
    @Attribute(.unique) var id: UUID = UUID()
    var symbol: String
    var name: String
    
    init(symbol: String, name: String) {
        self.symbol = symbol
        self.name = name
    }
}

/// Alert model for price alerts
@Model
final class PriceAlert {
    @Attribute(.unique) var id: UUID = UUID()
    var tickerSymbol: String
    var targetPrice: Double
    var alertType: AlertType
    var isActive: Bool = true
    var createdDate: Date = Date()
    
    init(tickerSymbol: String, targetPrice: Double, alertType: AlertType) {
        self.tickerSymbol = tickerSymbol
        self.targetPrice = targetPrice
        self.alertType = alertType
    }
}

/// Types of price alerts
enum AlertType: String, CaseIterable, Codable {
    case above = "above"
    case below = "below"
    
    var displayName: String {
        switch self {
        case .above: return "Above"
        case .below: return "Below"
        }
    }
}
