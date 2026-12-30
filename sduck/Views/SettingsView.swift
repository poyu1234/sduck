import SwiftUI
import SwiftData

struct SettingsView: View {
    @Environment(\.modelContext) private var modelContext
    @EnvironmentObject private var container: DIContainer
    
    @State private var showingDeleteConfirmation = false
    @State private var showingAbout = false
    @State private var notificationsEnabled = true
    @State private var priceAlertsEnabled = true
    @State private var refreshInterval: RefreshInterval = .fiveMinutes
    @State private var defaultCurrency: Currency = .usd
    
    var body: some View {
        NavigationView {
            List {
                // Notifications Section
                Section(header: Text("Notifications")) {
                    Toggle("Enable Notifications", isOn: $notificationsEnabled)
                    
                    Toggle("Price Alerts", isOn: $priceAlertsEnabled)
                        .disabled(!notificationsEnabled)
                }
                
                // Data & Sync Section
                Section(header: Text("Data & Sync")) {
                    HStack {
                        Text("Refresh Interval")
                        Spacer()
                        Picker("Refresh Interval", selection: $refreshInterval) {
                            ForEach(RefreshInterval.allCases, id: \.self) { interval in
                                Text(interval.displayName).tag(interval)
                            }
                        }
                        .pickerStyle(MenuPickerStyle())
                    }
                    
                    HStack {
                        Text("Default Currency")
                        Spacer()
                        Picker("Currency", selection: $defaultCurrency) {
                            ForEach(Currency.allCases, id: \.self) { currency in
                                Text(currency.rawValue.uppercased()).tag(currency)
                            }
                        }
                        .pickerStyle(MenuPickerStyle())
                    }
                    
                    Button("Sync Data Now") {
                        syncData()
                    }
                    .foregroundColor(.blue)
                }
                
                // Portfolio Management Section
                Section("Portfolio Management") {
                    NavigationLink(destination: Text("Portfolio Management - Coming Soon")) {
                        Label("Manage Assets", systemImage: "folder")
                    }
                    
                    NavigationLink(destination: Text("Export Data - Coming Soon")) {
                        Label("Export Data", systemImage: "square.and.arrow.up")
                    }
                    
                    NavigationLink(destination: Text("Import Data - Coming Soon")) {
                        Label("Import Data", systemImage: "square.and.arrow.down")
                    }
                }
                .headerProminence(.increased)
                
                // About Section
                Section("About") {
                    NavigationLink(destination: Text("About - Coming Soon")) {
                        Label("About", systemImage: "info.circle")
                            .foregroundColor(.blue)
                    }
                }
                .headerProminence(.increased)
                
                // Danger Zone Section
                Section(header: Text("Danger Zone")) {
                    Button("Clear All Data") {
                        showingDeleteConfirmation = true
                    }
                    .foregroundColor(.red)
                }
            }
            .navigationTitle("Settings")
        }
        .sheet(isPresented: $showingAbout) {
            Text("About - Coming Soon")
                .navigationTitle("About")
                .padding()
        }
        .alert("Clear All Data", isPresented: $showingDeleteConfirmation) {
            Button("Cancel", role: .cancel) { }
            Button("Delete All", role: .destructive) {
                clearAllData()
            }
        } message: {
            Text("This will permanently delete all your portfolios, transactions, watchlist items, and settings. This action cannot be undone.")
        }
    }
    
    private func syncData() {
        // Implement data synchronization
        print("Syncing data...")
    }
    
    private func clearAllData() {
        do {
            // Delete all portfolios
            let portfolioDescriptor = FetchDescriptor<Portfolio>()
            let portfolios = try modelContext.fetch(portfolioDescriptor)
            for portfolio in portfolios {
                modelContext.delete(portfolio)
            }
            
            // Delete all stocks
            let stockDescriptor = FetchDescriptor<Stock>()
            let stocks = try modelContext.fetch(stockDescriptor)
            for stock in stocks {
                modelContext.delete(stock)
            }
            
            // Delete all transactions
            let transactionDescriptor = FetchDescriptor<Transaction>()
            let transactions = try modelContext.fetch(transactionDescriptor)
            for transaction in transactions {
                modelContext.delete(transaction)
            }
            
            // Delete all watchlist items
            let watchlistDescriptor = FetchDescriptor<WatchlistItem>()
            let watchlistItems = try modelContext.fetch(watchlistDescriptor)
            for item in watchlistItems {
                modelContext.delete(item)
            }
            
            // Delete all news articles
            let newsDescriptor = FetchDescriptor<NewsArticle>()
            let newsArticles = try modelContext.fetch(newsDescriptor)
            for article in newsArticles {
                modelContext.delete(article)
            }
            
            // Delete all alerts
            let alertDescriptor = FetchDescriptor<PriceAlert>()
            let alerts = try modelContext.fetch(alertDescriptor)
            for alert in alerts {
                modelContext.delete(alert)
            }
            
            try modelContext.save()
        } catch {
            print("Failed to clear data: \(error)")
        }
    }
}

enum RefreshInterval: String, CaseIterable {
    case oneMinute = "1m"
    case fiveMinutes = "5m"
    case fifteenMinutes = "15m"
    case thirtyMinutes = "30m"
    case oneHour = "1h"
    
    var displayName: String {
        switch self {
        case .oneMinute:
            return "1 Minute"
        case .fiveMinutes:
            return "5 Minutes"
        case .fifteenMinutes:
            return "15 Minutes"
        case .thirtyMinutes:
            return "30 Minutes"
        case .oneHour:
            return "1 Hour"
        }
    }
}

enum PortfolioType: String, CaseIterable {
    case investment = "investment"
    case retirement = "retirement"
    case trading = "trading"
    case watchlist = "watchlist"
}

#Preview {
    SettingsView()
        .modelContainer(for: [Portfolio.self, Stock.self, Transaction.self, WatchlistItem.self, PriceAlert.self, NewsArticle.self], inMemory: true)
        .environmentObject(DIContainer.shared)
}
