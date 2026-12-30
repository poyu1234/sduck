//
//  ContentView.swift
//  sduck
//
//  Created by Po Yu Chen on 2025/9/27.
//

import SwiftUI
import SwiftData

struct ContentView: View {
    @Environment(\.modelContext) private var modelContext
    @EnvironmentObject private var container: DIContainer
    
    var body: some View {
        TabView {
            DashboardView()
                .tabItem {
                    Label("Portfolio", systemImage: "chart.pie.fill")
                }
            
            WatchlistView()
                .tabItem {
                    Label("Watchlist", systemImage: "star.fill")
                }
            
            NewsView()
                .tabItem {
                    Label("News", systemImage: "newspaper.fill")
                }
            
            SettingsView()
                .tabItem {
                    Label("Settings", systemImage: "gear")
                }
        }
        .accentColor(.blue)
    }
}

#Preview {
    ContentView()
        .modelContainer(for: [
            PortfolioAsset.self,
            Transaction.self,
            PortfolioSnapshot.self,
            PriceSnapshot.self,
            UserTag.self,
            AppSettings.self
        ], inMemory: true)
        .environmentObject(DIContainer.shared)
}
